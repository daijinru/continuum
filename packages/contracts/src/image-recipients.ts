export const maxImageMembers = 6;
export type ImageRecipient = {
  id: string;
  name: string;
  provider: "codex" | "claude";
  revision: number;
};

export function imageRecipients(text: string, members: ImageRecipient[]) {
  const found: ImageRecipient[] = [];
  for (const line of text.trim().split(/\n(?=(?:\+|->|→)[ \t]+@)/u)) {
    const name = /^@([\p{L}\p{N}_-]+)(?=$|[\s：:,，])/u.exec(
      line.replace(/^(?:\+|->|→)[ \t]+/u, ""),
    )?.[1];
    const member = members.find((b) => b.name === name);
    if (!member || found.some((b) => b.id === member.id)) return;
    const { id, provider, revision } = member;
    if (!Number.isInteger(revision) || !["codex", "claude"].includes(provider))
      return;
    found.push({ id, provider, revision, name: member.name });
  }
  return found.length >= 2 && found.length <= maxImageMembers ? found : undefined;
}
