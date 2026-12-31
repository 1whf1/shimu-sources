const origin = "https://18comic.pw";
const categories = [
  { id: "latest", name: "最新漫画", path: "/albums?o=mr" },
  { id: "hot", name: "总榜", path: "/albums?o=mv" },
  { id: "month", name: "月榜", path: "/albums?t=m&o=mv" },
  { id: "weekly-hot", name: "周榜", path: "/albums?o=mv&t=w" },
  { id: "tag:doujin", name: "同人", path: "/albums/doujin?o=mr" },
  { id: "tag:single", name: "单本", path: "/albums/single?o=mr" },
  { id: "tag:short", name: "短篇", path: "/albums/short?o=mr" },
  { id: "tag:another", name: "其他类", path: "/albums/another?o=mr" },
  { id: "tag:hanman", name: "韩漫", path: "/albums/hanman?o=mr" },
  { id: "tag:meiman", name: "英文漫画", path: "/albums/meiman?o=mr" },
];

function fetchPage(path, allowMissing = false) {
  const response = host.fetch({
    method: "GET", url: origin + path, routeGroup: "catalog",
    headers: { Accept: "text/html", "Accept-Language": "zh-CN,zh;q=0.9", "User-Agent": "Mozilla/5.0" },
    timeoutMs: 4500, limit: 2 * 1024 * 1024, anyStatus: allowMissing,
  });
  if (allowMissing && !response.blocked &&
      (response.status === 404 || host.parseUrl(response.url).path === "/error/album_missing")) return null;
  if (response.status !== 200 || response.oversized || response.blocked) throw new Error("站点未返回完整页面");
  return { nodes: elements(host.parseHtml(response.body)), url: response.url };
}

function elements(root) {
  const result = [];
  function visit(node) {
    if (!node.children) return;
    for (const child of node.children) {
      if (!child.tag || ["script", "style", "template"].includes(child.tag)) continue;
      result.push(child);
      visit(child);
    }
  }
  visit(root);
  return result;
}

function hasClass(node, name) {
  return node.attrs?.class?.split(/\s+/).includes(name);
}

function text(node) {
  if (!node) return;
  if (node.tag === "br") return "\n";
  if (node.text !== undefined) return node.text;
  if (node.children) return node.children.map(text).join("");
}

function label(node) {
  const value = text(node)?.trim();
  if (value) return value;
}

function imageUrl(node, page) {
  const attrs = node.attrs;
  const raw = attrs["data-original"] || attrs["data-src"] || attrs.src;
  if (!raw || /\/blank\.jpg(?:\?|$)/.test(raw)) throw new Error("站点未提供图片地址");
  return host.resolveUrl(page, raw);
}

function favorite(nodes) {
  const bookmark = nodes.find(n => hasClass(n, "fa-bookmark"));
  if (bookmark && hasClass(bookmark, "fas")) return true;
  if (bookmark && hasClass(bookmark, "far") && !nodes.some(n => n.attrs?.href === "#login-modal")) return false;
}

function item(sourceId, title, image, page) {
  if (!title || !image) throw new Error("站点未提供完整的作品信息");
  return {
    id: host.dramaId(sourceId), source: host.source, sourceId, title,
    cover: imageUrl(image, page), reading: { url: origin + "/album/" + sourceId + "#comments" },
  };
}

function searchText(value) {
  return value.normalize("NFKC").toLowerCase().replace(/[\s\u200b\ufeff]+/g, "");
}

function list(path, page, query, category) {
  const { nodes, url } = fetchPage(path);
  if (query && nodes.some(n => hasClass(n, "text-danger") && /查無|查无/.test(label(n)))) {
    return { items: [], hasMore: false };
  }
  const items = [];
  const seen = new Set();
  const keyword = query && searchText(query);
  let resultCards = 0;
  for (const card of nodes) {
    if (card.tag !== "div") continue;
    const heading = card.children?.find(child => hasClass(child, "video-title"));
    if (!heading || (query && hasClass(heading, "title-truncate-index"))) continue;
    const parts = elements(card);
    const link = parts.find(n => n.tag === "a" && /^\/album\/\d+(?:[/?#]|$)/.test(n.attrs?.href));
    if (!link) continue;
    const id = link.attrs.href.split("/")[2];
    if (seen.has(id)) continue;
    resultCards++;
    const title = label(heading);
    const authors = parts.filter(n => n.tag === "a" && /[?&]main_tag=2(?:&|$)/.test(n.attrs?.href)).map(label);
    const tags = parts.filter(n => n.tag === "a" && hasClass(n, "tag")).map(label).filter(Boolean);
    if (keyword && (!category || category === "title")) {
      const fields = category === "title" ? [title] : [title, ...authors, ...tags];
      if (!fields.some(field => field && searchText(field).includes(keyword))) continue;
    }
    const drama = item(id, title, elements(link).find(n => n.tag === "img"), url);
    if (authors.length) drama.reading.author = authors.join("、");
    drama.reading.likes = label(parts.find(n => hasClass(n, "label-loveicon")));
    drama.reading.favorite = favorite(parts);
    drama.badge = label(parts.find(n => hasClass(n, "label-latest")));
    drama.category = label(parts.find(n => hasClass(n, "label-category")));
    drama.tags = tags;
    seen.add(id);
    items.push(drama);
  }
  if (!resultCards && !nodes.some(n => hasClass(n, "text-danger") && /查無|查无/.test(label(n)))) {
    if (query && nodes.some(n => hasClass(n, "title-truncate-index"))) return { items, hasMore: false };
    if (query && Array.from(query).length === 1) throw new Error("官网未返回结果，请用两个以上字符搜索");
    throw new Error("站点未返回目录页面");
  }
  const next = new RegExp("[?&]page=" + (page + 1) + "(?:[&#]|$)");
  const hasMore = nodes.some(n => n.tag === "a" && next.test(n.attrs?.href));
  return { items, hasMore };
}

function names(nodes, type) {
  const group = nodes.find(n => n.attrs?.["data-type"] === type);
  if (group) return elements(group).filter(n => n.tag === "a").map(label).filter(Boolean);
}

function search(page, query, category) {
  const number = /^(?:JM\s*)?(\d+)$/i.exec(query.normalize("NFKC").trim());
  if (number && (!category || category === "title")) {
    if (page !== 1) return { items: [], hasMore: false };
    const id = number[1].replace(/^0+(?=\d)/, "");
    const response = fetchPage("/album/" + id, true);
    if (!response) return { items: [], hasMore: false };
    const canonical = response.nodes.find(n => n.tag === "link" && n.attrs?.rel === "canonical");
    const [, type, albumId] = host.parseUrl(canonical?.attrs.href || response.url).path.split("/");
    if (type !== "album" || albumId !== id) return { items: [], hasMore: false };
    return { items: [parseDetail(id, response).drama], hasMore: false };
  }
  const types = { title: 1, author: 2, tag: 3 };
  const path = "/search/photos?search_query=" + encodeURIComponent(query);
  return list(path + (category ? "&main_tag=" + types[category] : "") + "&page=" + page, page, query, category);
}

function chaptersFor(nodes, sourceId, url, title) {
  const links = nodes.filter(n => n.tag === "a" && /^\/photo\/\d+(?:[/?#]|$)/.test(n.attrs?.href));
  const indexed = links.filter(n => /^\d+$/.test(n.attrs["data-index"]));
  const entries = indexed.length
    ? indexed.sort((a, b) => Number(a.attrs["data-index"]) - Number(b.attrs["data-index"]))
    : links.slice(0, 1);
  const chapters = [];
  const seen = new Set();
  for (const link of entries) {
    const id = link.attrs.href.split("/")[2];
    if (seen.has(id)) continue;
    const heading = elements(link).find(n => hasClass(n, "h2_series"));
    const name = indexed.length ? label(heading || link) : title;
    if (!name) throw new Error("禁漫天堂未提供章节名");
    seen.add(id);
    chapters.push({
      id: host.chapterId(sourceId, id), source: host.source,
      title: name.replace(/\s+/g, " "), currentEpisode: chapters.length + 1,
      mediaType: "reader", pageUrl: host.resolveUrl(url, "/photo/" + id),
    });
  }
  if (!chapters.length) throw new Error("禁漫天堂未提供可阅读的章节");
  return chapters;
}

function detail(sourceId) {
  if (!/^\d+$/.test(sourceId)) throw new Error("禁漫天堂漫画编号无效");
  return parseDetail(sourceId, fetchPage("/album/" + sourceId));
}

function parseDetail(sourceId, { nodes, url }) {
  const title = label(nodes.find(n => n.tag === "h1"));
  const cover = nodes.find(n => n.tag === "img" && n.attrs?.itemprop === "image");
  const drama = item(sourceId, title, cover, url);
  const chapters = chaptersFor(nodes, sourceId, url, title);
  drama.totalEpisode = chapters.length;
  drama.tags = names(nodes, "tags");
  drama.category = drama.tags?.find(tag => /^(同人|單本|单本|短篇|其他類|其他类|韓漫|韩漫|英文漫畫|英文漫画)$/.test(tag));
  drama.desc = label(nodes.find(n => n.tag === "h2" && hasClass(n, "p-t-5")));
  const info = drama.reading;
  info.author = names(nodes, "author")?.join("、");
  info.comments = label(nodes.find(n => n.attrs?.id === "total_video_comments"));
  info.likes = label(nodes.find(n => n.attrs?.id === "albim_likes_" + sourceId));
  const favoriteLink = nodes.find(n => hasClass(n, "favorite"));
  if (favoriteLink) info.favorite = favorite([favoriteLink, ...elements(favoriteLink)]);
  const count = label(nodes.find(n => hasClass(n, "pagecount")));
  info.pages = count?.match(/[\d,]+/)?.[0];
  for (const node of nodes) {
    if (node.attrs?.itemprop !== "datePublished") continue;
    const date = label(node);
    if (date?.startsWith("上架")) info.posted = node.attrs.content;
    if (date?.startsWith("更新")) info.updated = node.attrs.content;
  }
  const views = nodes.find(n => n.tag === "span" && n.children?.some(child =>
    child.tag === "span" && /^次[观觀]看$/.test(label(child))));
  drama.views = label(views)?.match(/^[\d.,]+[KkMm万萬]?/)?.[0];
  return { drama, chapters };
}

module.exports = {
  categories() { return categories.map(({ id, name }) => ({ id, name })); },
  validCategory(category) { return category === "" || categories.some(entry => entry.id === category); },
  catalogPage(page, category) {
    if (!category) return page === 1 ? list("/enter", page) : { items: [], hasMore: false };
    const entry = categories.find(row => row.id === category);
    if (!entry) throw new Error("禁漫天堂没有此分类");
    return list(entry.path + "&page=" + page, page);
  },
  search,
  detail,
  resolveMedia() { throw new Error("漫画章节由拾幕内嵌阅读器打开"); },
};
