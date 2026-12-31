const origin = "https://99xs.sbs";
const articlePattern = /^\/article\/(\d+)(?:\/([1-9]\d*))?\/?$/;
const categoryPattern = /^\/article\/category\/([^/]+)\/?$/;

function hasClass(node, value) {
  return node?.attrs?.class?.split(/\s+/).includes(value);
}

function elements(node) {
  const result = [];
  function visit(parent) {
    for (const child of parent.children || []) {
      if (!child.tag) continue;
      result.push(child);
      visit(child);
    }
  }
  visit(node);
  return result;
}

function label(node) {
  if (!node || ["script", "style", "iframe", "ins", "template"].includes(node.tag)) return "";
  if (node.tag === "br") return "\n";
  if (node.text !== undefined) return node.text;
  return (node.children || []).map(label).join("");
}

function fetchPage(path, marker = 'id="grid-wrapper"') {
  const response = host.fetch({
    method: "GET", url: origin + path, routeGroup: "catalog", routeHtmlMarker: marker,
    timeoutMs: 5000, limit: 2 * 1024 * 1024,
    headers: { Accept: "text/html", "User-Agent": "Mozilla/5.0" },
  });
  if (response.status !== 200 || response.oversized) throw new Error("CA情色小说未返回完整页面");
  return elements(host.parseHtml(response.body));
}

function linkPath(node) {
  if (node.tag === "a" && node.attrs?.href) return host.parseUrl(node.attrs.href, origin).path;
}

function book(sourceId, title) {
  if (!title) throw new Error("CA情色小说未提供作品标题");
  return {
    id: host.dramaId(sourceId), source: host.source, sourceId, title,
    reading: { url: origin + "/article/" + sourceId },
  };
}

function list(path, searching = false) {
  const nodes = fetchPage(path, searching ? 'class="search ' : undefined);
  const body = nodes.find(node => node.tag === "body");
  if (searching && hasClass(body, "search-no-results")) return { items: [], hasMore: false };
  const grid = nodes.find(node => node.attrs?.id === "grid-wrapper");
  if (!grid || (searching && !hasClass(body, "search-results"))) throw new Error("CA情色小说未返回目录页面");
  const items = new Map();
  for (const card of elements(grid).filter(node => node.tag === "article")) {
    const fields = elements(card);
    const heading = fields.find(node => node.tag === "h2" && hasClass(node, "post-title"));
    const link = heading?.children?.find(node => node.tag === "a");
    const match = link && articlePattern.exec(linkPath(link));
    if (!match || items.has(match[1])) continue;
    const item = book(match[1], label(link).trim());
    const category = fields.find(node => node.attrs?.rel === "category tag");
    if (category) item.category = label(category).trim();
    const date = fields.find(node => node.tag === "time" && hasClass(node, "published"));
    const posted = date?.attrs?.datetime?.match(/^\d{4}-\d{2}-\d{2}/);
    if (posted) item.reading.posted = posted[0];
    const excerpt = fields.find(node => hasClass(node, "entry-summary"));
    if (excerpt) item.desc = label(excerpt).trim();
    items.set(item.sourceId, item);
  }
  if (!items.size) throw new Error("CA情色小说未返回作品列表");
  return {
    items: Array.from(items.values()),
    hasMore: nodes.some(node => node.tag === "a" && node.attrs?.rel === "next" && hasClass(node, "nextpostslink")),
  };
}

function categories() {
  const sidebar = fetchPage("/enter").find(node => hasClass(node, "widget_categories"));
  if (!sidebar) throw new Error("CA情色小说未返回分类");
  return elements(sidebar).flatMap(node => {
    const match = categoryPattern.exec(linkPath(node));
    const name = match && label(node).trim();
    return name ? [{ id: encodeURIComponent(match[1]), name }] : [];
  });
}

function validCategory(category) {
  return category === "" || /^(?:[a-z0-9_-]|%[\da-f]{2})+$/i.test(category);
}

function chapterPath(sourceId, page) {
  return "/article/" + sourceId + (page === 1 ? "" : "/" + page);
}

function article(path, sourceId) {
  const nodes = fetchPage(path, 'postid-' + sourceId + ' ');
  const body = nodes.find(node => node.tag === "body");
  const article = nodes.find(node => hasClass(node, "post-inner") && hasClass(node, "group"));
  if (!article || !hasClass(body, "postid-" + sourceId)) throw new Error("CA情色小说未返回对应作品");
  return elements(article);
}

function detail(sourceId) {
  if (!/^\d+$/.test(sourceId)) throw new Error("CA情色小说作品编号无效");
  const nodes = article(chapterPath(sourceId, 1), sourceId);
  const drama = book(sourceId, label(nodes.find(node => node.tag === "h1" && hasClass(node, "entry-title"))).trim());
  const pagination = nodes.find(node => hasClass(node, "wp-pagenavi"));
  let total = 1;
  if (pagination) {
    const summary = label(elements(pagination).find(node => hasClass(node, "pages")));
    const match = /共\s*(\d+)\s*[页頁]/.exec(summary);
    if (!match) throw new Error("CA情色小说未返回章节总数");
    total = Number(match[1]);
    if (!Number.isSafeInteger(total) || total < 1 || total > 10000) throw new Error("CA情色小说章节总数无效");
  }
  const chapters = Array.from({ length: total }, (_, index) => {
    const page = index + 1;
    return {
      id: host.chapterId(sourceId, String(page)), source: host.source,
      title: total === 1 ? "正文" : "第 " + page + " 页", currentEpisode: page,
      mediaType: "reader", pageUrl: origin + chapterPath(sourceId, page),
    };
  });
  drama.totalEpisode = total;
  return { drama, chapters };
}

function novelChapter(pageUrl) {
  const match = articlePattern.exec(host.parseUrl(pageUrl).path);
  if (!match) throw new Error("CA情色小说章节地址无效");
  const page = match[2] ? Number(match[2]) : 1;
  const nodes = article(chapterPath(match[1], page), match[1]);
  const pagination = nodes.find(node => hasClass(node, "wp-pagenavi"));
  if (page > 1 && (!pagination || label(elements(pagination).find(node => node.attrs?.["aria-current"] === "page")).trim() !== String(page))) {
    throw new Error("CA情色小说未返回对应章节");
  }
  const entry = nodes.find(node => hasClass(node, "entry-inner"));
  if (!entry) throw new Error("CA情色小说未返回章节正文");
  const blocks = elements(entry)
    .filter(node => node.tag === "p" || node.tag === "blockquote" && !elements(node).some(child => child.tag === "p"))
    .map(node => label(node).trim())
    .filter(Boolean)
    .map(text => ({ text }));
  if (!blocks.length) throw new Error("CA情色小说未返回章节正文");
  return blocks;
}

module.exports = {
  categories, validCategory, detail, novelChapter,
  catalogPage(page, category) {
    if (!validCategory(category)) throw new Error("CA情色小说分类无效");
    const base = category ? "/article/category/" + category : "";
    return list(page > 1 ? base + "/page/" + page : base || "/enter");
  },
  search(page, query) {
    const base = "/search/" + encodeURIComponent(query.trim());
    return list(page === 1 ? base : base + "/page/" + page, true);
  },
  resolveMedia() { throw new Error("小说章节由拾幕原生阅读器打开"); },
};
