const assetRoot = "https://assets.science.nasa.gov/content/dam/science/cds/svs/a000000/";
const categories = [
  { id: "phases", name: "月相" },
  { id: "orbit", name: "轨道" },
];
const clips = [
  { id: "phases-2026", title: "2026 年月相变化", category: "phases", folder: "a005500/a005587", file: "phases_2026_fancy_1080p30.mp4" },
  { id: "phases-2025", title: "2025 年月相变化", category: "phases", folder: "a005400/a005415", file: "phases_2025_fancy_720p30.mp4" },
  { id: "phases-2024", title: "2024 年月相变化", category: "phases", folder: "a005100/a005187", file: "phases_2024_plain_1080p30.mp4" },
  { id: "orbit-2024", title: "2024 年月球运行轨道", category: "orbit", folder: "a005100/a005187", file: "orbit_2024_1080p30.mp4" },
];
const cover = "https://assets.science.nasa.gov/dynamicimage/assets/science/cds/svs/a000000/a005400/a005415/comp-0120_print.jpg?w=1024&h=576&fit=clip";

function drama(clip) {
  const description = "NASA 科学可视化工作室制作。";
  return {
    id: host.dramaId(clip.id), source: host.source, sourceId: clip.id,
    title: clip.title, name: clip.title, desc: description, intro: description,
    cover, totalEpisode: 1,
  };
}

module.exports = {
  categories() {
    return categories;
  },
  validCategory(category) {
    return category === "" || categories.some((item) => item.id === category);
  },
  catalogPage(page, category) {
    const selected = clips.filter((clip) => !category || clip.category === category);
    return { items: page === 1 ? selected.map(drama) : [], hasMore: false };
  },
  search(page, query) {
    const text = query.trim().toLowerCase();
    const selected = clips.filter((clip) => clip.title.includes(text) || "nasa".includes(text));
    return { items: page === 1 && text ? selected.map(drama) : [], hasMore: false };
  },
  detail(sourceId) {
    const clip = clips.find((item) => item.id === sourceId);
    if (!clip) throw new Error("未找到这段 NASA 视频");
    return {
      drama: drama(clip),
      chapters: [{ id: host.chapterId(clip.id, "1"), source: host.source, title: clip.title, currentEpisode: 1 }],
    };
  },
  resolveMedia(task) {
    const clip = clips.find((item) => host.dramaId(item.id) === task.dramaId);
    if (!clip) throw new Error("未找到这段 NASA 视频");
    return { url: assetRoot + clip.folder + "/" + clip.file };
  },
};
