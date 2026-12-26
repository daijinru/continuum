// Sequence bounds paging. The stable id verifies that the row still belongs
// to this workspace and conversation, even if another database uses that seq.
export function parseMessageLink(hash: string) {
  const match =
    /^#(chat|(?:bots|groups)\/[\w-]+\/[\w-]+)\/message\/([1-9]\d*)\/([\w-]+)(?:\/(question|reply))?$/.exec(
      hash,
    );
  if (!match) return;
  const [, route, number, id, part] = match;
  const seq = Number(number);
  if (!Number.isSafeInteger(seq) || (route === "chat") === Boolean(part))
    return;
  return { route, seq, id, part };
}

export function localMessageLink(value: string) {
  const prefix = location.origin + "/";
  if (!value.startsWith(prefix)) return;
  const hash = value.slice(prefix.length);
  const link = parseMessageLink(hash);
  return link && { ...link, hash };
}

// Only recognize complete, locally generated links. Never request a pasted URL.
export function* messageLinks(text: string) {
  for (const match of text.matchAll(
    /https?:\/\/[^\s<>"'，。！？；：、（）“”]+/g,
  )) {
    const value = match[0].replace(/[),.\]!?;:]+$/, "");
    const link = localMessageLink(value);
    if (link)
      yield { ...link, start: match.index, end: match.index + value.length };
  }
}
