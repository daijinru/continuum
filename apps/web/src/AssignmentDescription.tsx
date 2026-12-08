import React, { useState } from "react";
import ReactMarkdown from "react-markdown";
import { msg } from "./i18n.ts";
import { Markdown } from "./Markdown.tsx";
import { issueMaterialNotice } from "../../../packages/contracts/src/issue-material.ts";

type Source = { resource: string; link: string };

export function descriptionText(text: string, title: string) {
  const body = text.trim();
  if (body === title.trim()) return "";
  const newline = body.indexOf("\n");
  return newline >= 0 && body.slice(0, newline).trim() === title.trim()
    ? body.slice(newline + 1).trimStart() : body;
}

// The detail view receives the resource and link recorded at intake. Only
// interpret the generated envelope when it matches that assignment's source.
function quotedIssue(text: string, source?: Source) {
  if (!source) return;
  for (const notice of Object.values(issueMaterialNotice)) {
    const boundary = "\n\n" + source.resource + "\n" + source.link + "\n" + notice + "\n";
    const at = text.lastIndexOf(boundary);
    if (at < 0) continue;
    try {
      const issue = JSON.parse(text.slice(at + boundary.length));
      if (typeof issue?.title === "string" && typeof issue.body === "string") {
        return { instruction: text.slice(0, at), title: issue.title as string, body: issue.body as string };
      }
    } catch { /* Keep an incomplete older record readable in its original form. */ }
  }
}

function InlineMarkdown({ text }: { text: string }) {
  return <ReactMarkdown skipHtml allowedElements={["strong", "em", "code", "del"]} unwrapDisallowed>{text}</ReactMarkdown>;
}

function excerpt(text: string) {
  return text.trim().split(/\n\s*\n/, 1)[0].slice(0, 160);
}

export function AssignmentExcerpt({ text, title }: { text: string; title: string }) {
  const preview = excerpt(descriptionText(text, title));
  return preview ? <p className="assignment-excerpt"><InlineMarkdown text={preview} /></p> : null;
}

export function AssignmentDescription({ text, source }: { text: string; source?: Source }) {
  const [open, setOpen] = useState(false);
  if (!text) return null;
  const issue = quotedIssue(text, source);
  const content = <>
    <Markdown text={issue?.instruction ?? text} linkImages />
    {issue && <section className="assignment-source">
      <small>{msg("Source issue")}</small>
      <h3>{issue.title}</h3>
      <Markdown text={issue.body} linkImages baseUrl={source?.link} />
    </section>}
  </>;
  if (!issue && text.length <= 240 && text.split("\n").length <= 4) {
    return <div className="assignment-description">{content}</div>;
  }
  return <details className="assignment-description assignment-disclosure" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>
      <span className="assignment-disclosure-label">{msg("Assignment content")}</span>
      <span className="assignment-excerpt"><InlineMarkdown text={excerpt(issue?.instruction ?? text)} /></span>
    </summary>
    {open && content}
  </details>;
}
