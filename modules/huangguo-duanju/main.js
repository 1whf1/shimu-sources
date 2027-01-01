const sites = ["hgduanju2.net", "hgduanju2.com", "hgduanju1.net", "hgduanju1.com"];
const origins = sites.map(site => "https://" + site);
const base = origins[1];
const idPattern = /^[1-9]\d*$/;
const categoryPattern = /^ai-[a-z0-9-]+$/;
const browser = "Mozilla/5.0";
const aiOrigin = "https://pku.xxbgwypx.cc";
const aiReferer = "https://huangguoai.com/";
const aiBrowser = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6 Mobile/15E148 Safari/604.1";

function rankedOrigins() {
  const cached = host.cacheGet("route-order");
  if (cached !== null) return JSON.parse(cached);
  const probes = host.probeRoutes(origins.map(origin => ({
    url: origin + "/status.html?ts=" + Date.now(), userAgent: browser, timeoutMs: 2000, limit: 128,
  })));
  const ordered = origins.map((origin, index) => ({
    origin, cost: probes[index]?.body?.trim() === "ok" ? probes[index].elapsedMs : Infinity,
  })).sort((a, b) => a.cost - b.cost);
  const result = ordered.map(route => route.origin);
  if (Number.isFinite(ordered[0].cost)) host.cacheSet("route-order", JSON.stringify(result), 300000);
  return result;
}

function request(origin, path, method = "GET") {
  const headers = { Accept: "application/json, text/html", Referer: origin + "/", "User-Agent": browser };
  const options = { url: origin + path, method, headers, timeoutMs: 2700, limit: 2 << 20, anyStatus: true };
  if (method === "POST") {
    headers["Content-Type"] = "application/json";
    headers["X-HG-Public-JSON"] = "1";
    options.body = "{}";
  }
  const response = host.fetch(options);
  if (response.status !== 200 || response.oversized || response.blocked) {
    throw new Error("黄果线路请求失败（" + response.status + "）");
  }
  return response.body;
}

function dataFrom(body) {
  const reply = JSON.parse(body);
  if (reply.status !== 1 || !reply.data) throw new Error(reply.msg || "黄果接口未返回数据");
  return reply.data;
}

function fromSite(path, read = dataFrom) {
  let failure;
  for (const origin of rankedOrigins()) {
    try {
      return read(request(origin, path), origin);
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

function firstPage(path, marker, read, timeoutMs = 8000, group = "public-pages", entry = origins[0]) {
  const response = host.fetch({
    url: entry + path, method: "GET", headers: { Accept: "application/json, text/html", Referer: entry + "/", "User-Agent": browser },
    routeGroup: group, routeHtmlMarker: marker, timeoutMs, limit: 2 << 20,
  });
  const origin = origins.find(candidate => response.url.startsWith(candidate + "/"));
  if (!origin) throw new Error("黄果返回了无效的线路地址");
  return read(response.body, origin);
}

function drama(row, origin = base) {
  const sourceId = String(row.id);
  if (!idPattern.test(sourceId) || !row.title?.trim()) throw new Error("黄果剧集缺少 ID 或标题");
  return {
    id: host.dramaId(sourceId), source: host.source, sourceId, title: row.title.trim(),
    cover: row.cover && host.resolveUrl(origin, row.cover), desc: row.description,
    episodeCount: row.episode_count, tags: row.tags,
    score: row.score > 0 ? String(row.score) : undefined,
    onlineDate: row.created_at?.slice(0, 10),
    releaseStatus: row.is_finished ? "completed" : undefined,
  };
}

function listing(path, page) {
  return fromSite(path, (body, origin) => {
    const data = dataFrom(body);
    return { items: data.items.map(row => drama(row, origin)), hasMore: page < data.pagination.pages };
  });
}

function* elements(node) {
  if (node.tag) yield node;
  for (const child of node.children || []) yield* elements(child);
}

function originals(page) {
  const path = page === 1 ? "/original/" : "/original/" + page + "/";
  return fromSite(path, (body, origin) => {
    const nodes = Array.from(elements(host.parseHtml(body)));
    const hasClass = (node, name) => node.attrs?.class?.split(/\s+/).includes(name);
    const items = nodes.filter(node => hasClass(node, "hg-drama-card")).map(card => {
      const fields = Array.from(elements(card));
      const link = fields.find(node => hasClass(node, "hg-drama-card__cover-link"));
      const image = fields.find(node => node.tag === "img" && node.attrs?.["data-src"]);
      const title = fields.find(node => hasClass(node, "hg-drama-card__title"));
      const id = /^\/video\/(\d+)\/$/.exec(link?.attrs?.href)?.[1];
      if (!id || !title) throw new Error("黄果原创目录格式已变化");
      const name = Array.from(elements(title)).find(node => node.tag === "a")?.children?.map(node => node.text).join("");
      return drama({ id, title: name, cover: image?.attrs["data-src"] }, origin);
    });
    if (!items.length) throw new Error("黄果未返回原创目录");
    return { items, hasMore: nodes.some(node => node.tag === "a" && node.attrs?.rel === "next") };
  });
}

function detailFromCatalog(sourceId) {
  if (!idPattern.test(sourceId)) throw new Error("黄果剧集 ID 无效");
  return firstPage("/api/videos/" + sourceId, "episode_count", (body, origin) => {
    const data = dataFrom(body);
    const item = drama(data, origin);
    if (item.sourceId !== sourceId) throw new Error("黄果返回了其他剧集");
    const episodes = data.episodes?.length ? data.episodes : [{ ep_num: 1, title: "第1集" }];
    const chapters = episodes.map(row => {
      const number = Number(row.ep_num);
      if (!Number.isSafeInteger(number) || number < 1) throw new Error("黄果返回了无效集数");
      return {
        id: host.chapterId(sourceId, "ep-" + number), source: host.source,
        title: row.title || "第" + number + "集", currentEpisode: number,
        pageUrl: origin + "/video/" + sourceId + "/" + (number > 1 ? "ep-" + number + "/" : ""),
      };
    });
    return { drama: item, chapters: chapters.sort((a, b) => a.currentEpisode - b.currentEpisode) };
  }, 4000);
}

function detailFromPage(sourceId) {
  const path = "/video/" + sourceId + "/";
  return firstPage(path, 'data-ep-playable-count="', (body, origin) => {
    const nodes = Array.from(elements(host.parseHtml(body)));
    const meta = name => nodes.find(node => node.tag === "meta" && node.attrs?.property === name)?.attrs.content;
    if (!origins.some(site => meta("og:url") === site + path)) throw new Error("黄果返回了其他剧集页面");
    const info = nodes.find(node => node.attrs?.["data-ep-playable-count"] !== undefined)?.attrs;
    const count = Number(info?.["data-ep-playable-count"]);
    const total = Number(info?.["data-ep-total-count"]);
    if (!Number.isSafeInteger(count) || !Number.isSafeInteger(total) || count < 1 || count > total) {
      throw new Error("黄果剧集页面未提供有效集数");
    }
    const episodes = new Map();
    for (const node of nodes) {
      if (node.tag !== "a" || !hasClass(node, "hg-web-play__ep")) continue;
      const number = Number(node.attrs["data-ep-id"]);
      if (!Number.isSafeInteger(number) || number < 1 || number > total) continue;
      const episodePath = path + (number === 1 ? "" : "ep-" + number + "/");
      if (node.attrs.href !== episodePath) continue;
      episodes.set(number, {
        id: host.chapterId(sourceId, "ep-" + number), source: host.source,
        title: "第" + number + "集", currentEpisode: number, pageUrl: origin + episodePath,
      });
    }
    if (episodes.size !== count) throw new Error("黄果剧集页面的可播集数不完整");
    const item = drama({ id: sourceId, title: nodeText(byClass(nodes, "hg-web-play__title")),
      cover: meta("og:image"), description: meta("og:description"), episode_count: total,
      is_finished: info["data-ep-finished"] === "1" }, origin);
    return { drama: item, chapters: Array.from(episodes.values()).sort((a, b) => a.currentEpisode - b.currentEpisode) };
  }, 4500, "detail-pages", base);
}

function detail(sourceId) {
  if (!idPattern.test(sourceId)) throw new Error("黄果剧集 ID 无效");
  try {
    return detailFromPage(sourceId);
  } catch (_) {
    try {
      return detailFromCatalog(sourceId);
    } catch (_) {
      return detailFromPlayback(sourceId);
    }
  }
}

function detailFromPlayback(sourceId) {
  const dramaId = host.dramaId(sourceId);
  const routes = playbackRequests({ dramaId, chapter: { currentEpisode: 1 } }, true);
  const route = routes.find(candidate => Array.isArray(candidate.episodesMeta?.playable_ranges));
  if (!route) throw new Error("黄果未返回可播集数，请重试");
  const { playable_ranges: ranges, playable_count: count, total_episodes: total, is_finished: finished } = route.episodesMeta;
  if (!Number.isSafeInteger(total) || total < 1 || total > 5000 || !Number.isSafeInteger(count)) {
    throw new Error("黄果返回了无效的总集数");
  }
  const chapters = [];
  let previous = 0;
  for (const [start, end] of ranges) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start <= previous || end < start || end > total) {
      throw new Error("黄果返回了无效的可播集数");
    }
    for (let number = start; number <= end; number++) {
      chapters.push({ id: host.chapterId(sourceId, "ep-" + number), source: host.source,
        title: "第" + number + "集", currentEpisode: number,
        pageUrl: route.origin + "/video/" + sourceId + "/" + (number > 1 ? "ep-" + number + "/" : "") });
    }
    previous = end;
  }
  if (!chapters.length || chapters.length !== count) throw new Error("黄果返回的可播集数不完整");
  host.cacheSet("first-episode-" + sourceId, JSON.stringify(routes), 10000);
  return { drama: { id: dramaId, source: host.source, sourceId, episodeCount: total,
    releaseStatus: finished ? "completed" : undefined }, chapters };
}

function requestOrder(key, defaults = [origins[2], origins[1], origins[3], origins[0]]) {
  const preferred = host.cacheGet(key);
  return defaults.includes(preferred) ? [preferred, ...defaults.filter(origin => origin !== preferred)] : defaults;
}

function playbackRequests(task, retry = false) {
  const sourceId = task.dramaId.slice(host.source.length + 1);
  const episode = Number(task.chapter.currentEpisode);
  if (!task.dramaId.startsWith(host.source + ":") || !idPattern.test(sourceId) || !Number.isSafeInteger(episode) || episode < 1) {
    throw new Error("黄果播放集数无效");
  }
  if (episode === 1) {
    const key = "first-episode-" + sourceId;
    const cached = host.cacheGet(key);
    if (cached) {
      host.cacheSet(key, "", 0);
      return JSON.parse(cached);
    }
  }
  const path = "/api/videos/" + sourceId + "/episodes/" + episode + "/playback";
  const episodePath = "/video/" + sourceId + "/" + (episode > 1 ? "ep-" + episode + "/" : "");
  const routes = [];
  let failure;
  const parallel = host.probeRoutesJSONPost === true;
  const order = parallel
    ? requestOrder("playback-origin", retry ? undefined : [aiOrigin, origins[2], origins[1], origins[3]])
    : rankedOrigins();
  const responses = parallel ? host.probeRoutes(order.map((origin, index) => ({
    url: origin + path, referer: origin === aiOrigin ? aiReferer : origin + (retry ? "/" : episodePath),
    userAgent: origin === aiOrigin ? aiBrowser : browser, timeoutMs: retry ? 6500 : 4200,
    delayMs: retry ? index * 350 : index * 200, limit: 128 << 10,
    jsonBody: "{}", bodyMarker: '"streams"', headers: { Accept: "application/json", "X-HG-Public-JSON": "1" },
  })), retry ? 650 : 350) : null;
  for (const [index, origin] of order.entries()) {
    const started = Date.now();
    try {
      const fetched = responses ? responses[index] : null;
      if (responses && !fetched?.body) continue;
      const data = dataFrom(fetched ? fetched.body : request(origin, path, "POST"));
      if (String(data.id) !== sourceId || Number(data.ep) !== episode) throw new Error("黄果返回了其他分集的播放信息");
      const stream = data.streams?.main || data.streams?.hevc;
      if (!stream || data.manifest_method !== "GET") throw new Error("黄果未返回可用播放清单");
      const referer = origin === aiOrigin ? aiReferer : origin + "/";
      routes.push({ origin, url: host.resolveUrl(referer, stream), referer, elapsed: fetched ? fetched.elapsedMs : Date.now() - started, episodesMeta: data.episodes_meta });
    } catch (error) {
      failure = error;
    }
  }
  if (!routes.length) throw failure || new Error("黄果线路均未返回播放信息，请重试");
  return routes;
}

function probe(routes, path, sample, fast) {
  return host.probeRoutes(routes.map(route => ({
    url: route[path], referer: sample ? segmentReferer(route.segment) : route.referer, userAgent: browser, timeoutMs: fast ? 1600 : 2500, bodyMarker: sample ? undefined : "#EXTM3U", sample,
  })), fast ? 400 : (sample ? 450 : 0));
}

function readPlaylists(routes, fast) {
  return probe(routes, "url", false, fast).flatMap((result, index) => {
    const playlist = result?.body?.trim();
    if (!playlist?.startsWith("#EXTM3U")) return [];
    const segment = /^#EXTINF:[^\r\n]*\r?\n(?:#[^\r\n]*\r?\n)*([^#\r\n]+)/m.exec(playlist)?.[1];
    const child = /^#EXT-X-STREAM-INF:[^\r\n]*\r?\n([^#\r\n]+)/m.exec(playlist)?.[1];
    if (!segment && !child) return [];
    const address = host.resolveUrl(result.url, (segment || child).trim());
    const route = routes[index];
    return [{ ...route, url: fast || segment ? result.url : address, playlist,
      segment: segment ? address : undefined, elapsed: route.elapsed + result.elapsedMs }];
  });
}

function segmentReferer(segment) {
  const cdn = host.parseUrl(segment);
  return cdn.scheme + "://" + cdn.host + "/";
}

function resolveMedia(task) {
  try {
    return prepareMedia(task, false);
  } catch (_) {
    return prepareMedia(task, true);
  }
}

function prepareMedia(task, retry) {
  const fast = !retry;
  const routes = playbackRequests(task, retry);
  const playlists = readPlaylists(routes, fast);
  if (fast && playlists.length) {
    playlists.sort((a, b) => Number(b.origin === aiOrigin) - Number(a.origin === aiOrigin) || a.elapsed - b.elapsed);
    const [preferred, ...variants] = playlists.map(playbackOption);
    host.cacheSet("playback-origin", playlists[0].origin, 180000);
    return { ...preferred, variants };
  }
  const masters = playlists.filter(route => !route.segment);
  const media = playlists.filter(route => route.segment);
  if (masters.length) media.push(...readPlaylists(masters, fast).filter(route => route.segment));
  if (!media.length) throw new Error("黄果线路均未返回可播放的清单");
  const ranked = probe(media, "segment", true, fast).map((sample, index) => {
    const route = media[index];
    return { route, speed: sample?.bytes ? sample.bytes / Math.max(1, route.elapsed + sample.elapsedMs) : 0 };
  }).sort((a, b) => b.speed - a.speed || a.route.elapsed - b.route.elapsed);
  if (!ranked[0].speed) throw new Error("黄果线路的视频分片均读取失败");
  host.cacheSet("playback-origin", ranked[0].route.origin, 180000);
  const [preferred, ...variants] = ranked.map(({ route }) => playbackOption(route));
  return { ...preferred, variants };
}

function playbackOption({ url, playlist, referer, origin, segment }) {
  const routeId = origin.slice("https://".length);
  const credentials = segment ? { referer: segmentReferer(segment), userAgent: browser } : undefined;
  const name = origin === aiOrigin ? "黄果 AI" : "线路 " + (sites.indexOf(routeId) + 1);
  return { url, playlist, referer, credentials, routeId, routeName: name + " · " + routeId };
}

const slugPattern = /^[a-z0-9][a-z0-9_-]{0,99}$/i;
const homeSections = [
  ["original", "黄果原创"], ["recommend", "精选推荐"],
  ["newest", "最近上新"], ["hot", "热播短剧"],
];
function hasClass(node, name) {
  return node?.attrs?.class?.split(/\s+/).includes(name);
}

function byClass(nodes, name) {
  return nodes.find(node => hasClass(node, name));
}

function nodeText(node) {
  if (!node || ["script", "style", "iframe", "noscript"].includes(node.tag)) return "";
  if (node.tag === "br") return "\n";
  return node.text ?? (node.children || []).map(nodeText).join("");
}

function picture(node, origin) {
  const address = node?.attrs?.["data-src"] || node?.attrs?.src;
  return address && !address.startsWith("data:") ? host.resolveUrl(origin, address) : undefined;
}

function siteVideo(row, origin) {
  const item = drama(row, origin);
  return { ...item, description: item.desc, episodes: item.episodeCount === undefined ? undefined : Number(item.episodeCount),
    heat: row.hot === undefined ? undefined : String(row.hot) };
}

function htmlVideos(nodes, origin) {
  const found = new Map();
  for (const card of nodes.filter(node => hasClass(node, "hg-drama-card"))) {
    const fields = Array.from(elements(card));
    const link = byClass(fields, "hg-drama-card__cover-link");
    const id = /^\/video\/(\d+)\/?$/.exec(link?.attrs?.href)?.[1];
    const title = nodeText(byClass(fields, "hg-drama-card__title")).trim() || card.attrs?.["data-track-item-name"];
    if (!id || !title || found.has(id)) continue;
    const image = link && Array.from(elements(link)).find(node => node.tag === "img");
    const score = parseFloat(nodeText(byClass(fields, "hg-drama-card__score")));
    const episodeCount = /\d+/.exec(nodeText(byClass(fields, "hg-drama-card__episode")))?.[0];
    const tags = fields.filter(node => hasClass(node, "hg-tag")).map(node => nodeText(node).trim());
    found.set(id, siteVideo({ id, title, cover: picture(image, origin), score, episode_count: episodeCount, tags }, origin));
  }
  return Array.from(found.values());
}

function htmlTopic(node, origin) {
  const fields = Array.from(elements(node));
  const id = /^\/topics\/([^/]+)\/$/.exec(node.attrs.href)?.[1];
  const title = nodeText(byClass(fields, "hg-topic-card__title")).trim();
  if (!slugPattern.test(id || "") || !title) throw new Error("黄果专题卡片格式已变化");
  return { id, title, cover: picture(fields.find(field => field.tag === "img"), origin),
    description: nodeText(byClass(fields, "hg-topic-card__desc")).trim(),
    meta: nodeText(byClass(fields, "hg-topic-card__meta")).trim() };
}

function topicCard(row, origin) {
  if (!slugPattern.test(row.slug) || !row.title?.trim()) throw new Error("黄果未返回有效专题");
  return { id: row.slug, title: row.title, description: row.intro,
    cover: row.cover && host.resolveUrl(origin, row.cover), meta: row.video_count + "部剧集" };
}

function htmlPage(path, read) {
  return fromSite(path, (body, origin) => read(Array.from(elements(host.parseHtml(body))), origin));
}

function homeHero(nodes, origin) {
  const script = nodes.find(node => node.tag === "script" && node.attrs?.["data-hero-slides"] !== undefined);
  if (!script) return [];
  const slides = JSON.parse((script.children || []).map(node => node.text).join(""));
  return slides.filter(row => !row.isAd && idPattern.test(String(row.videoId))).map(row => {
    if (!row.cover || !row.thumb) throw new Error("\u9ec4\u679c\u9996\u9875\u8f6e\u64ad\u7f3a\u5c11\u5c01\u9762");
    const video = siteVideo({ id: row.videoId, title: row.title, cover: row.thumb,
      description: row.desc, episode_count: /\d+/.exec(row.episode)?.[0], score: row.score, tags: row.tags }, origin);
    return { drama: { ...video, badge: row.episode }, banner: host.resolveUrl(origin, row.cover),
      mobileBanner: row.mobileCover && host.resolveUrl(origin, row.mobileCover) };
  });
}

function home() {
  return firstPage("/enter", "hg-section", (body, origin) => {
    const nodes = Array.from(elements(host.parseHtml(body)));
    const tags = nodes.filter(node => hasClass(node, "hg-tagrow__item")).flatMap(node => {
      const id = /^\/tag\/([^/]+)\/$/.exec(node.attrs.href)?.[1];
      const title = nodeText(node).trim();
      return id && title && slugPattern.test(id) ? [{ id, title }] : [];
    });
    const sections = homeSections.map(([id, title]) => {
      const section = nodes.find(node => node.tag === "section" && hasClass(node, "hg-section") &&
        Array.from(elements(node)).some(child => child.tag === "h2" && nodeText(child).trim() === title));
      const items = section ? htmlVideos(Array.from(elements(section)), origin) : [];
      if (!items.length) throw new Error("黄果首页缺少「" + title + "」");
      return { id, title, items };
    });
    const topics = nodes.filter(node => hasClass(node, "hg-topic-card")).map(node => htmlTopic(node, origin));
    if (!tags.length || !topics.length) throw new Error("黄果首页未返回标签或专题推荐");
    return { hero: homeHero(nodes, origin), tags, sections, topics };
  });
}

function searchLanding() {
  return htmlPage("/search/", (nodes, origin) => {
    const section = byClass(nodes, "hg-search-guess-block");
    if (!section) throw new Error("黄果搜索页未返回猜你喜欢");
    const hot = nodes.filter(node => hasClass(node, "hg-search-hot__item")).map(node => {
      const fields = Array.from(elements(node));
      const id = /^\/video\/(\d+)\/?$/.exec(node.attrs?.href)?.[1];
      const title = nodeText(byClass(fields, "hg-search-hot__name")).trim();
      const metric = nodeText(byClass(fields, "hg-search-hot__plays")).trim();
      const rank = parseInt(nodeText(byClass(fields, "hg-search-hot__rank")), 10);
      return title ? { title, metric, rank: rank || undefined, drama: id ? siteVideo({id, title}, origin) : undefined } : null;
    }).filter(Boolean);
    const items = htmlVideos(Array.from(elements(section)), origin);
    if (!hot.length || !items.length) throw new Error("黄果搜索页未返回热搜榜或猜你喜欢");
    return { hot, items };
  });
}

function tagPage(path, read) {
  const order = requestOrder("tag-origin", [aiOrigin, origins[3], origins[1], origins[2]]);
  const marker = 'class="hg-list-page';
  const parse = (body, origin) => {
    const nodes = Array.from(elements(host.parseHtml(body)));
    const canonical = nodes.find(node => node.tag === "link" && node.attrs?.rel === "canonical")?.attrs.href;
    if (!canonical || host.parseUrl(canonical, origin).path !== path) throw new Error("黄果返回了其他标签页面");
    return read(nodes, origin);
  };
  const responses = host.probeRoutes(order.map((origin, index) => ({
    url: origin + path, referer: origin === aiOrigin ? aiReferer : origin + "/",
    userAgent: origin === aiOrigin ? aiBrowser : browser, headers: { Accept: "text/html" },
    timeoutMs: 4000, delayMs: index * 250, limit: 2 << 20, bodyMarker: marker,
  })), 350).filter(result => result?.body).sort((a, b) => a.elapsedMs - b.elapsedMs);
  for (const response of responses) {
    const origin = order.find(candidate => response.url.startsWith(candidate + "/"));
    if (!origin) continue;
    try {
      const data = parse(response.body, origin);
      host.cacheSet("tag-origin", origin, 180000);
      return data;
    } catch (_) {
      // Keep looking if a mirror returned an incomplete or unrelated page.
    }
  }
  return firstPage(path, marker, parse, 6500);
}

function catalogSection(view, key, page) {
  if (view === "tag" && !slugPattern.test(key)) throw new Error("黄果标签无效");
  if (view === "section" && !["recommend", "newest"].includes(key)) throw new Error("黄果栏目无效");
  const path = view === "tag" ? "/tag/" + key + (page === 1 ? "/" : "/page/" + page + "/") :
    "/" + key + (page === 1 ? "/" : "/" + page + "/");
  const read = (nodes, origin) => {
    const section = byClass(nodes, "hg-list-page");
    if (!section) throw new Error("黄果未返回剧集列表");
    const items = htmlVideos(Array.from(elements(section)), origin);
    if (!items.length) throw new Error("黄果剧集列表为空");
    return { items, hasMore: nodes.some(node => node.tag === "a" && node.attrs?.rel === "next") };
  };
  return view === "tag" ? tagPage(path, read) : htmlPage(path, read);
}

function commentItem(row, topLevel) {
  const id = String(row.id);
  if (!idPattern.test(id) || typeof row.content !== "string") throw new Error("Invalid comment data");
  return {
    id, author: row.nickname?.trim() || "匿名用户", avatarColor: row.avatar_color,
    text: row.content, time: row.time, likes: row.like_count, pinned: row.is_pinned === true,
    replyTo: row.reply_to_nickname,
    ...(topLevel ? { replyCount: row.reply_count, replies: row.reply_list?.map(reply => commentItem(reply, false)) } : {}),
  };
}

function commentPage(key, page, replies, force) {
  const [video, target, revision] = JSON.parse(key);
  if (!idPattern.test(video) || !idPattern.test(String(target))) throw new Error("黄果评论参数无效");
  const first = !replies && page === 1 && !revision;
  const cacheKey = "comments-v2:" + video + ":" + target;
  const cached = first && !force && host.cacheGet(cacheKey);
  if (cached) return JSON.parse(cached);
  const basePath = "/api/videos/" + video + "/comments";
  const path = replies ? basePath + "/" + target + "/replies?size=50&page=" + page :
    basePath + "?size=20&sort=playback&ep=" + target + "&page=" + page +
      (revision ? "&revision=" + encodeURIComponent(revision) : "");
  const read = body => {
    const data = dataFrom(body);
    if (!replies && String(data.ep) !== String(target)) throw new Error("评论与当前集不匹配");
    const paging = data.pagination;
    return { items: data.items.map(row => commentItem(row, !replies)), total: paging.total,
      page: paging.page, hasMore: paging.page < paging.pages, revision: data.revision };
  };
  const pagePath = "/video/" + video + "/" + (!replies && Number(target) > 1 ? "ep-" + target + "/" : "");
  function race(address, refererPath, timeoutMs, defaults) {
    const order = requestOrder("comment-origin", defaults);
    const results = host.probeRoutes(order.map((origin, index) => ({
      url: origin + address, referer: origin === aiOrigin ? aiReferer : origin + refererPath,
      userAgent: origin === aiOrigin ? aiBrowser : browser,
      timeoutMs, delayMs: index * 350, limit: 256 << 10,
      headers: { Accept: "application/json" }, bodyMarker: '"pagination"',
    })), 400).filter(result => result?.body).sort((a, b) => a.elapsedMs - b.elapsedMs);
    for (const result of results) {
      try {
        const data = read(result.body);
        const origin = order.find(candidate => result.url.startsWith(candidate + "/"));
        if (origin) host.cacheSet("comment-origin", origin, 180000);
        return data;
      } catch (_) {
        // Try the other responses if this mirror returned an invalid page.
      }
    }
  }
  const data = race(path, "/", 3200, [aiOrigin, origins[1], origins[2], origins[3]]) ||
    race(path + "&_t=" + Date.now(), pagePath, 4000, [aiOrigin, origins[0], origins[2], origins[1]]) ||
    firstPage(path, "pagination", read, 5000);
  if (first) host.cacheSet(cacheKey, JSON.stringify(data), 45000);
  return data;
}

function sitePage(view, key, page, force) {
  switch (view) {
    case "home":
    case "search": {
      const cacheKey = view === "home" ? "site-page-home-v2" : "site-page-search";
      const cached = !force && host.cacheGet(cacheKey);
      if (cached) return JSON.parse(cached);
      const data = view === "home" ? home() : searchLanding();
      host.cacheSet(cacheKey, JSON.stringify(data), 45000);
      return data;
    }
    case "comments": return commentPage(key, page, false, force);
    case "commentReplies": return commentPage(key, page, true, force);
    case "section":
    case "tag": return catalogSection(view, key, page);
    case "topics": return fromSite("/api/topics?page=" + page + "&size=24", (body, origin) => {
      const data = dataFrom(body);
      return { topics: data.items.map(row => topicCard(row, origin)), hasMore: page < data.pagination.pages };
    });
    case "topic": {
      if (!slugPattern.test(key)) throw new Error("黄果专题无效");
      return fromSite("/api/topics/" + key + "?page=" + page + "&size=24", (body, origin) => {
        const data = dataFrom(body);
        return { topic: topicCard(data.topic, origin), topics: data.related.map(row => topicCard(row, origin)),
          items: data.videos.items.map(row => siteVideo(row, origin)), hasMore: page < data.videos.pagination.pages };
      });
    }
    default: throw new Error("黄果页面无效");
  }
}

function rankingPage(boardId, page) {
  const key = boardId.replace(/^huangguo-duanju-/, "");
  if (!["hot", "recommend", "potential"].includes(key) || page !== 1) throw new Error("黄果榜单无效");
  return fromSite("/api/ranks/" + key, (body, origin) => ({
    items: dataFrom(body).items.map(row => ({ rank: row.rank, drama: drama({ ...row, id: row.video_id }, origin),
      metric: [row.metric_label, row.metric_value].filter(value => value !== undefined).join(" ") })), totalPages: 1,
  }));
}

function suggestions(query) {
  return fromSite("/api/search/suggest?q=" + encodeURIComponent(query), body => dataFrom(body).items);
}

module.exports = {
  validCategory(category) { return ["", "original", "hot"].includes(category) || categoryPattern.test(category); },
  categories() {
    return fromSite("/api/site/categories/video", body => [
      { id: "original", name: "黄果原创" },
      { id: "hot", name: "热播短剧" },
      ...dataFrom(body).items.map(row => ({ id: row.route, name: row.name })),
    ]);
  },
  catalogPage(page, category) {
    if (category === "" || category === "original") return originals(page);
    const path = category === "hot" ? "/api/videos" : "/api/videos/category/" + encodeURIComponent(category);
    return listing(path + "?sort=hot&page=" + page + "&size=24", page);
  },
  search(page, query) {
    return listing("/api/search?type=video&q=" + encodeURIComponent(query.trim()) + "&page=" + page + "&size=20", page);
  },
  sitePage,
  rankingPage,
  suggestions,
  detail,
  resolveMedia,
};
