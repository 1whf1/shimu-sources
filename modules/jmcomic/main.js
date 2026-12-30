const origin = "https://18comic6.com";
const categories = [
  { id: "latest", name: "最新漫画", path: "/albums?o=mr" },
  { id: "hot", name: "热门排行", path: "/albums?o=mv" },
  { id: "month", name: "本月热门", path: "/albums?t=m&o=mv" },
  { id: "weekly-hot", name: "本周热门", path: "/albums?o=mv&t=w" },
  { id: "tag:doujin", name: "同人", path: "/albums/doujin?o=mr" },
  { id: "tag:single", name: "单本", path: "/albums/single?o=mr" },
  { id: "tag:short", name: "短篇", path: "/albums/short?o=mr" },
  { id: "tag:another", name: "其他类", path: "/albums/another?o=mr" },
  { id: "tag:hanman", name: "韩漫", path: "/albums/hanman?o=mr" },
  { id: "tag:meiman", name: "英文漫画", path: "/albums/meiman?o=mr" },
];

function text(value) {
  return value.replace(/<[^>]*>/g, "").replace(/&(?:amp|quot|apos|lt|gt|nbsp|#39);/g, entity => ({
    "&amp;": "&", "&quot;": '"', "&apos;": "'", "&lt;": "<", "&gt;": ">", "&nbsp;": " ", "&#39;": "'",
  })[entity]).trim();
}

function attribute(tag, key) {
  const match = tag.match(new RegExp("(?:^|\\s)" + key + '="([^"]*)"', "i"));
  return match ? text(match[1]) : "";
}

function meta(html, name) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    if (attribute(tag, "property") === name || attribute(tag, "name") === name) {
      return attribute(tag, "content");
    }
  }
  return "";
}

function fetchPage(path) {
  return host.fetch({
    method: "GET", url: origin + path, routeGroup: "catalog",
    headers: { Accept: "text/html", "Accept-Language": "zh-CN,zh;q=0.9", "User-Agent": "Mozilla/5.0" },
    timeoutMs: 6500, limit: 2 * 1024 * 1024,
  });
}

function coverURL(raw, page) {
  if (raw.startsWith("https://")) return raw;
  if (raw.startsWith("//")) return "https:" + raw;
  if (raw.startsWith("/")) return "https://" + host.parseUrl(page).hostname + raw;
  return "";
}

function item(sourceId, title, cover) {
  return { id: host.dramaId(sourceId), source: host.source, sourceId, title, cover, totalEpisode: 1 };
}

function list(path, page, home) {
  const response = fetchPage(path);
  const items = [];
  const seen = new Set();
  for (const card of response.body.matchAll(/<a\b([^>]+)>([\s\S]*?)<\/a>/gi)) {
    const link = attribute(card[1], "href").match(/\/album\/(\d+)(?:[/?#]|$)/);
    const image = card[2].match(/<img\b[^>]*>/i);
    if (!link || !image || seen.has(link[1])) continue;
    const source = attribute(image[0], "data-original") || attribute(image[0], "data-src") ||
      (path.startsWith("/albums") && attribute(image[0], "src"));
    if (!source || /\/blank\.jpg(?:\?|$)/i.test(source)) continue;
    const title = attribute(image[0], "alt") || attribute(image[0], "title") || attribute(card[1], "title");
    if (!title) continue;
    seen.add(link[1]);
    items.push(item(link[1], title, coverURL(source, response.url)));
  }
  if (!items.length && !/search_query|\/search\/photos/.test(response.body)) {
    throw new Error("禁漫天堂未返回目录页面");
  }
  const next = new RegExp("[?&]page=" + (page + 1) + "(?:[&#\"]|$)");
  return { items, hasMore: items.length > 0 && (home || next.test(response.body.replace(/&amp;/g, "&"))) };
}

function chaptersFor(html, sourceId, pageUrl) {
  const base = "https://" + host.parseUrl(pageUrl).host;
  const links = [];
  const indexed = [];
  for (const tag of html.match(/<a\b[^>]*>/gi) || []) {
    const href = attribute(tag, "href");
    const path = href.startsWith(base + "/") ? href.slice(base.length) : href;
    const id = path.match(/^\/photo\/(\d+)(?:[/?#]|$)/);
    if (!id) continue;
    const entry = { id: id[1], url: base + path };
    links.push(entry);
    if (attribute(tag, "data-album") === entry.id && /^\d+$/.test(attribute(tag, "data-index"))) {
      indexed.push({ ...entry, index: Number(attribute(tag, "data-index")) });
    }
  }
  const entries = indexed.length ? indexed.sort((a, b) => a.index - b.index) : links.slice(0, 1);
  const seen = new Set();
  return entries.filter(entry => {
    if (seen.has(entry.id)) return false;
    seen.add(entry.id);
    return true;
  }).map((entry, index) => ({
    id: host.chapterId(sourceId, entry.id), source: host.source,
    title: "第 " + (index + 1) + " 话", currentEpisode: index + 1,
    mediaType: "reader", pageUrl: entry.url,
  }));
}

module.exports = {
  categories() { return categories.map(({ id, name }) => ({ id, name })); },
  validCategory(category) { return category === "" || categories.some(entry => entry.id === category); },
  catalogPage(page, category) {
    if (!category && page === 1) return list("/enter", page, true);
    const entry = categories.find(row => row.id === category) || categories[0];
    return list(entry.path + "&page=" + page, page, false);
  },
  search(page, query) {
    return list("/search/photos?search_query=" + encodeURIComponent(query) + "&page=" + page, page, false);
  },
  detail(sourceId) {
    if (!/^\d+$/.test(sourceId)) throw new Error("禁漫天堂漫画编号无效");
    const response = fetchPage("/album/" + sourceId);
    const heading = response.body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
    const title = meta(response.body, "og:title") || (heading ? text(heading[1]) : "");
    if (!title || !/\/photo\/\d+/.test(response.body)) throw new Error("禁漫天堂未返回漫画详情");
    const chapters = chaptersFor(response.body, sourceId, response.url);
    if (!chapters.length) throw new Error("禁漫天堂未提供可阅读的章节");
    const drama = item(sourceId, title, coverURL(meta(response.body, "og:image"), response.url));
    drama.totalEpisode = chapters.length;
    drama.desc = meta(response.body, "og:description") || meta(response.body, "description");
    return { drama, chapters };
  },
  resolveMedia() { throw new Error("漫画章节由拾幕内嵌阅读器打开"); },
};
