export function curriculumBoards() {
  const stateBoards = (process.env.KB_STATE_BOARDS ?? "Karnataka State Board")
    .split(",").map(board => board.trim()).filter(Boolean);
  return [...new Set(["CBSE", "ICSE", ...stateBoards])];
}

export function textbookLimitBytes(defaultMegabytes = 15) {
  const megabytes = Number(process.env.MAX_UPLOAD_MB ?? defaultMegabytes);
  return (Number.isSafeInteger(megabytes) && megabytes > 0 ? megabytes : defaultMegabytes) * 1024 ** 2;
}
