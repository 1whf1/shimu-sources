const origin = "https://18comic.pw";

function fetchPage(path) {
  const response = host.fetch({
    method: "GET", url: origin + path, routeGroup: "catalog",
    headers: { Accept: "text/html", "Accept-Language": "zh-CN,zh;q=0.9", "User-Agent": "Mozilla/5.0" },
    timeoutMs: 4500, limit: 2 * 1024 * 1024,
  });
  if (response.status !== 200 || response.oversized) throw new Error("站点未返回完整页面");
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
    cover: imageUrl(image, page), reading: { url: origin + "/novel/" + sourceId + "#comments" },
  };
}

function list(path, page, query) {
  const { nodes, url } = fetchPage(path);
  if (query && nodes.some(n => hasClass(n, "text-danger") && /查無|查无/.test(label(n)))) {
    return { items: [], hasMore: false };
  }
  const items = [];
  const seen = new Set();
  for (const card of nodes) {
    if (card.tag !== "div" || !card.children?.some(child => hasClass(child, "video-title"))) continue;
    const parts = elements(card);
    const link = parts.find(n => n.tag === "a" && /^\/novel\/\d+(?:[/?#]|$)/.test(n.attrs?.href));
    if (!link) continue;
    const id = link.attrs.href.split("/")[2];
    if (seen.has(id)) continue;
    const title = label(parts.find(n => hasClass(n, "video-title")));
    const drama = item(id, title, elements(link).find(n => n.tag === "img"), url);
    const authors = parts.filter(n => n.tag === "a" && /[?&]main_tag=2(?:&|$)/.test(n.attrs?.href)).map(label);
    if (authors.length) drama.reading.author = authors.join("、");
    drama.reading.likes = label(parts.find(n => hasClass(n, "label-loveicon")));
    drama.reading.favorite = favorite(parts);
    drama.badge = label(parts.find(n => hasClass(n, "label-latest")));
    drama.category = label(parts.find(n => hasClass(n, "label-category")));
    const latest = card.children.find(n => n.tag === "span" && hasClass(n, "title-truncate") && !hasClass(n, "video-title"));
    drama.reading.latest = label(latest);
    seen.add(id);
    items.push(drama);
  }
  if (!items.length && !nodes.some(n => hasClass(n, "text-danger") && /查無|查无/.test(label(n)))) {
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
  const types = { title: 1, author: 2, tag: 3 };
  const path = "/search/novels?search_query=" + encodeURIComponent(query);
  return list(path + (category ? "&main_tag=" + types[category] : "") + "&page=" + page, page, query);
}

function chaptersFor(nodes, sourceId, url) {
  const links = nodes.filter(n => n.tag === "a" && /^\d+$/.test(n.attrs?.["data-index"]) &&
    (/^\/novelchapters\/\d+$/.test(n.attrs.href) || n.attrs.href === "#coinbuynovel-modal"));
  links.sort((a, b) => Number(a.attrs["data-index"]) - Number(b.attrs["data-index"]));
  const chapters = [];
  const seen = new Set();
  for (const link of links) {
    const locked = link.attrs.href === "#coinbuynovel-modal";
    const id = locked ? link.attrs["data-ncid"] : link.attrs.href.split("/")[2];
    if (seen.has(id)) continue;
    const row = elements(link).find(n => n.tag === "li");
    const title = row?.children?.map(child => child.text).join("").trim().replace(/^\d+\.\s*/, "");
    if (!/^\d+$/.test(id) || !title) throw new Error("禁漫小说未返回完整的章节信息");
    seen.add(id);
    chapters.push({
      id: host.chapterId(sourceId, id), source: host.source, title, currentEpisode: chapters.length + 1,
      ...(locked ? { vip: true, mediaType: "locked" } : { mediaType: "reader", pageUrl: host.resolveUrl(url, link.attrs.href) }),
    });
  }
  if (!chapters.length) throw new Error("禁漫小说未提供章节目录");
  return chapters;
}

function detail(sourceId) {
  if (!/^\d+$/.test(sourceId)) throw new Error("禁漫小说编号无效");
  const { nodes, url } = fetchPage("/novel/" + sourceId);
  const title = label(nodes.find(n => n.tag === "h1"));
  const panel = nodes.find(n => hasClass(n, "novel-cover"));
  if (!panel) throw new Error("禁漫小说未提供书籍详情");
  const fields = elements(panel);
  const cover = fields.find(n => n.tag === "img" && n.attrs?.itemprop === "image");
  const drama = item(sourceId, title, cover, url);
  const chapters = chaptersFor(nodes, sourceId, url);
  drama.totalEpisode = chapters.length;
  drama.tags = names(nodes, "tags");
  drama.desc = label(nodes.find(n => hasClass(n, "intro-collapse-content")));
  const info = drama.reading;
  info.latest = chapters[chapters.length - 1].title;
  info.comments = label(nodes.find(n => n.attrs?.id === "total_novel_comments"));
  const actions = nodes.find(n => hasClass(n, "read-block"));
  if (actions) info.favorite = favorite(elements(actions));
  for (const node of fields) {
    if (node.tag !== "li") continue;
    const value = label(node);
    if (!value) continue;
    if (node.children.some(n => hasClass(n, "fa-eye"))) drama.views = value;
    if (node.children.some(n => hasClass(n, "fa-heart"))) info.likes = value;
    const pair = value.match(/^([^：:]+)[：:]\s*(.+)$/);
    if (!pair) continue;
    if (pair[1] === "作者") info.author = pair[2];
    if (pair[1] === "上架日期") info.posted = pair[2];
    if (pair[1] === "更新日期") info.updated = pair[2];
    if (pair[1] === "連載狀態" || pair[1] === "连载状态") info.status = pair[2];
  }
  if (/連載中|连载中/.test(info.status)) drama.releaseStatus = "ongoing";
  if (/完[結结]|完本/.test(info.status)) drama.releaseStatus = "completed";
  return { drama, chapters };
}

function novelChapter(pageUrl) {
  const path = host.parseUrl(pageUrl).path;
  if (!/^\/novelchapters\/\d+$/.test(path)) throw new Error("禁漫小说章节地址无效");
  const { nodes, url } = fetchPage(path);
  const blocks = [];
  let line = "";
  function flush() {
    if (line.trim()) blocks.push({ text: line.replace(/^[ \n]+|[ \n]+$/g, "") });
    line = "";
  }
  function read(node) {
    if (node.text !== undefined) {
      line += node.text.replace(/[ \t\r\n]+/g, " ");
      return;
    }
    if (node.tag === "br") {
      line += "\n";
      return;
    }
    if (node.tag === "img") {
      flush();
      blocks.push({ image: imageUrl(node, url) });
      return;
    }
    if (!node.children || ["script", "style", "ins", "iframe", "template"].includes(node.tag)) return;
    if (node.tag === "p" || node.tag === "div") flush();
    node.children.forEach(read);
    if (node.tag === "p" || node.tag === "div") flush();
  }
  // 标题、推荐和广告也在同一页面，仅依次读取正文容器。
  for (const node of nodes) {
    if (hasClass(node, "novel-content") && /^ncc\d+$/.test(node.attrs.id)) read(node);
  }
  if (!blocks.length) throw new Error("禁漫小说未返回章节正文");
  return blocks;
}

module.exports = {
  categories() { return []; },
  validCategory(category) { return category === ""; },
  catalogPage(page) {
    return list(page === 1 ? "/novels?o=mr" : "/novels?o=mr&page=" + page, page);
  },
  search,
  detail,
  novelChapter,
  resolveMedia() { throw new Error("小说章节由拾幕原生阅读器打开"); },
};
