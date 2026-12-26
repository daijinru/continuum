const names = {
  title: ["title", "标题"],
  start: ["start", "开始", "开始时间"],
  end: ["end", "结束", "结束时间"],
  location: ["location", "地点"],
  description: ["description", "备注", "说明"],
};
// Only advertise the calendar action for an unambiguous table. Never
// silently discard extra fields (for example reminders or attendees).
export function scheduleColumns(header: string[]) {
  if (header.length < 3 || header.length > 5) return;
  const labels = header.map((s) => s.trim().toLowerCase());
  const index = (field: keyof typeof names) =>
    labels.findIndex((s) => names[field].includes(s));
  const columns = {
    title: index("title"),
    start: index("start"),
    end: index("end"),
    location: index("location"),
    description: index("description"),
  };
  if (
    columns.title < 0 ||
    columns.start < 0 ||
    columns.end < 0 ||
    Object.values(columns).filter((i) => i >= 0).length !== header.length
  )
    return;
  return columns;
}
