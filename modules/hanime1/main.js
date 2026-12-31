const origin = "https://www.hanime133.com";
const releaseSort = "最新上市";
const uploadSort = "最新上傳";
const categories = [
  { id: "tag:hentai", name: "里番", genre: "裏番" },
  { id: "tag:short", name: "泡面番", genre: "泡麵番" },
  { id: "tag:motion", name: "Motion Anime", genre: "Motion Anime" },
  { id: "tag:3dcg", name: "3DCG", genre: "3DCG" },
  { id: "tag:2.5d", name: "2.5D", genre: "2.5D" },
  { id: "tag:2d", name: "2D动画", genre: "2D動畫" },
  { id: "tag:ai", name: "AI生成", genre: "AI生成" },
  { id: "tag:mmd", name: "MMD", genre: "MMD" },
  { id: "tag:cosplay", name: "Cosplay", genre: "Cosplay" },
  { id: "tag:preview", name: "新番预告", genre: "新番預告" },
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
    if (attribute(tag, "property") === name) return attribute(tag, "content");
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

function item(sourceId, title, cover) {
  return { id: host.dramaId(sourceId), source: host.source, sourceId, title, cover, totalEpisode: 1 };
}

function cards(html) {
  const items = [];
  const seen = new Set();
  // 作者和发布时间位于视频链接之后，绑定紧邻的副标题，避免串到下一张卡片。
  const pattern = /<a\b([^>]+)>([\s\S]*?)<\/a>(?:\s*<div\b[^>]*class="subtitle"[^>]*>([\s\S]*?)<\/div>)?/gi;
  for (const card of html.matchAll(pattern)) {
    const link = attribute(card[1], "href").match(/\/watch\?v=(\d+)(?:&|$)/);
    if (!link || seen.has(link[1])) continue;
    const title = card[2].match(/<[^>]+class="(title|home-rows-videos-title)"[^>]*>([\s\S]*?)<\/[^>]+>/i);
    if (!title) continue;
    const name = text(title[2]);
    if (!name) continue;
    seen.add(link[1]);
    const image = card[2].match(/<img\b[^>]*>/i);
    const drama = item(link[1], name, image ? attribute(image[0], "src") : "");
    const info = { landscape: title[1] === "title" };
    const duration = card[2].match(/class="duration"[^>]*>\s*([\d:]+)/i);
    if (duration) info.duration = duration[1];
    const date = card[2].match(/<div\b[^>]*>\s*(\d{1,2}月\d{1,2}日)\s*<\/div>/i);
    if (date) drama.badge = date[1];
    for (const stat of card[2].matchAll(/class="stat-item"[^>]*>([\s\S]*?)<\/div>/gi)) {
      const value = text(stat[1]).replace(/^thumb_up\s*/, "");
      if (value.endsWith("%")) info.likes = value;
      else if (/\d/.test(value)) drama.views = value;
    }
    if (card[3]) {
      const author = card[3].match(/<a\b[^>]*>([\s\S]*?)<\/a>/i);
      const posted = card[3].match(/class="subtitle-time"[^>]*>([\s\S]*?)<\/span>/i);
      if (author) {
        const name = text(author[1]);
        if (name) info.author = name;
      }
      if (posted) {
        const time = text(posted[1]).replace(/^•\s*/, "");
        if (time) info.posted = time;
      }
    }
    drama.videoCard = info;
    items.push(drama);
  }
  return items;
}

function playlist(html) {
  const items = [];
  const start = html.indexOf('id="playlist-scroll"');
  const end = html.indexOf('id="playlist-footer"', start);
  if (start < 0 || end < 0) return items;
  const rows = html.slice(start, end).split(/<div class="playlist-hover-wrap\b/).slice(1);
  for (const row of rows) {
    const id = attribute(row.slice(0, row.indexOf('>')), "data-href").match(/\/watch\?v=(\d+)(?:&|$)/);
    const title = row.match(/class="video-title"[^>]*>([\s\S]*?)<\/h4>/i);
    if (!id || !title || !text(title[1])) continue;
    const image = row.match(/<img\b[^>]*class="main-thumb"[^>]*>/i);
    const drama = item(id[1], text(title[1]), image ? attribute(image[0], "src") : "");
    const author = row.match(/class="meta-author"[^>]*>([\s\S]*?)<\/div>/i);
    const duration = row.match(/class="duration"[^>]*>\s*([\d:]+)/i);
    const stats = [...row.matchAll(/class="stat-item"[^>]*>([\s\S]*?)<\/div>/gi)];
    const views = stats.map(stat => text(stat[1])).find(value => /次$/.test(value));
    if (views) drama.views = views;
    drama.videoCard = { landscape: true };
    if (author) drama.videoCard.author = text(author[1]);
    if (duration) drama.videoCard.duration = duration[1];
    items.push({ number: items.length + 1, drama });
  }
  return items;
}

function banner(html) {
  const start = html.indexOf('id="home-banner-wrapper"');
  const end = html.indexOf('home-banner-play-btn', start);
  if (start < 0 || end < 0) return null;
  const body = html.slice(start, end);
  const image = html.lastIndexOf("<img", start);
  if (image < 0) return null;
  const cover = attribute(html.slice(image, html.indexOf(">", image)), "src");
  const link = cover.match(/\/image\/thumbnail\/(\d+)h\./);
  const title = body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  if (!link || !title || !text(title[1])) return null;
  const drama = item(link[1], text(title[1]), cover);
  drama.videoCard = { landscape: true };
  const subtitle = body.match(/<h4\b[^>]*>([\s\S]*?)<\/h4>/i);
  if (subtitle) {
    const [author, views, posted] = text(subtitle[1]).split(/\s*•\s*/);
    if (author) drama.videoCard.author = author;
    if (views) drama.views = views;
    if (posted) drama.videoCard.posted = posted;
  }
  const tags = [];
  for (const tag of body.matchAll(/<span\b[^>]*>([\s\S]*?)<\/span>/gi)) {
    const label = text(tag[1]);
    if (label) tags.push(label);
  }
  if (tags.length) drama.tags = tags;
  return drama;
}

function homePage() {
  const html = fetchPage("/enter").body;
  const items = new Map();
  function add(drama, section, position) {
    const existing = items.get(drama.id);
    if (existing) {
      existing.videoCard.sections[section] = position;
      if (drama.videoCard.duration) existing.videoCard.duration = drama.videoCard.duration;
      if (drama.videoCard.likes) existing.videoCard.likes = drama.videoCard.likes;
      return;
    }
    drama.videoCard.sections = { [section]: position };
    items.set(drama.id, drama);
  }
  const hero = banner(html);
  if (hero) add(hero, "hero", 1);
  for (const row of html.split(/<a\s+class="horizontal-row-title"/i).slice(1)) {
    const href = attribute(row.slice(0, row.indexOf(">")), "href");
    const sort = href.match(/\/search\?sort=([^&]+)$/);
    if (!sort) continue;
    const value = decodeURIComponent(sort[1]);
    if (value !== releaseSort && value !== uploadSort) continue;
    const section = value === releaseSort ? "release" : "upload";
    cards(row).forEach((drama, index) => add(drama, section, index + 1));
  }
  if (!items.size) throw new Error("Hanime1 未返回首页内容");
  return { items: Array.from(items.values()), hasMore: false };
}

function list(path, page, home) {
  const response = fetchPage(path);
  const items = cards(response.body);
  if (!items.length && !/hentai-form|search-form|\/search\?/.test(response.body)) {
    throw new Error("Hanime1 未返回目录页面");
  }
  const next = new RegExp("[?&]page=" + (page + 1) + "(?:[&#\"]|$)");
  return { items, hasMore: items.length > 0 && (home || next.test(response.body.replace(/&amp;/g, "&"))) };
}

module.exports = {
  categories() { return categories.map(({ id, name }) => ({ id, name })); },
  validCategory(category) {
    return ["", "home:all", "more:release", "more:upload"].includes(category) || categories.some(entry => entry.id === category);
  },
  catalogPage(page, category) {
    if (category === "home:all") return homePage();
    if (!category && page === 1) return list("/enter", page, true);
    if (!category || category === "more:release" || category === "more:upload") {
      const sort = category === "more:upload" ? uploadSort : releaseSort;
      return list("/search?sort=" + encodeURIComponent(sort) + "&page=" + page, page, false);
    }
    const entry = categories.find(row => row.id === category);
    if (!entry) throw new Error("Hanime1 分类无效");
    return list("/search?genre=" + encodeURIComponent(entry.genre) + "&page=" + page, page, false);
  },
  search(page, query, filters) {
    const params = [["query", query], ["page", String(page)]];
    if (filters && typeof filters === "object") {
      for (const key of ["genre", "sort", "date", "duration"]) {
        if (filters[key] && filters[key].length === 1) params.push([key, filters[key][0]]);
      }
      for (const tag of filters.tags || []) params.push(["tags[]", tag]);
      if (filters.tags && filters.tags.length && filters.broad) params.push(["broad", "on"]);
    }
    return list("/search?" + params.map(([key, value]) =>
      encodeURIComponent(key) + "=" + encodeURIComponent(value)).join("&"), page, false);
  },
  seasons(sourceId) {
    if (!/^\d+$/.test(sourceId)) throw new Error("Hanime1 视频编号无效");
    return playlist(fetchPage("/watch?v=" + sourceId).body);
  },
  detail(sourceId) {
    if (!/^\d+$/.test(sourceId)) throw new Error("Hanime1 视频编号无效");
    const response = fetchPage("/watch?v=" + sourceId);
    const title = meta(response.body, "og:title");
    if (!title || !/video-details-wrapper|og:video:duration/.test(response.body)) {
      throw new Error("Hanime1 未返回视频详情");
    }
    // 分类卡片使用本地化标题和海报，详情页的分享字段是原名和视频截图。
    const drama = {
      id: host.dramaId(sourceId), source: host.source, sourceId, totalEpisode: 1,
      desc: meta(response.body, "og:description"),
    };
    const tags = Array.from(response.body.matchAll(/class="single-video-tag"[^>]*>\s*<a\b[^>]*href="\/search\?tags[^>]*>([\s\S]*?)<\/a>/gi), tag => text(tag[1]));
    if (tags.length) drama.tags = [...new Set(tags)];
    return { drama, chapters: [{
      id: host.chapterId(sourceId, "video"), source: host.source, title: "第 1 集",
      currentEpisode: 1,
    }] };
  },
  resolveMedia(task) {
    const id = String(task.dramaId).match(/^hanime1:(\d+)$/);
    if (!id) throw new Error("Hanime1 视频编号无效");
    // 链接由详情页签发，播放时重新获取，避免使用过期的地址。
    const response = fetchPage("/watch?v=" + id[1]);
    const video = response.body.match(/<video\b[^>]*>[\s\S]*?<\/video>/i);
    const page = host.parseUrl(response.url);
    const options = [];
    const seen = new Set();
    for (const tag of video ? video[0].match(/<source\b[^>]*>/gi) || [] : []) {
      const raw = attribute(tag, "data-src") || attribute(tag, "src");
      if (!raw) continue;
      const url = raw.startsWith("/") && !raw.startsWith("//") ? "https://" + page.host + raw : raw;
      const parsed = host.parseUrl(url);
      if (parsed.scheme !== "https" || parsed.host !== page.host || parsed.userInfo || !/\.mp4$/i.test(parsed.path) || seen.has(url)) continue;
      seen.add(url);
      options.push({ url, referer: response.url, quality: Number(attribute(tag, "size")) || 0 });
    }
    if (!options.length) throw new Error("Hanime1 未提供可在站内播放的视频源");
    const [media, ...variants] = options;
    return { ...media, variants };
  },
};
