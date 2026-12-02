// The composer uses neutral send wording while the service interprets timing.
// A matching phrase alone never authorizes saving a preference.
export function mayRequestProjectDefault(text: string) {
  return /记住|记下|记得|默认|以后|今后|下次|往后|将来|每次|\b(?:remember|default|always|henceforth|next time|going forward|from now on|in the future|future (?:runs|tasks|assignments|investigations))\b/iu.test(text);
}
