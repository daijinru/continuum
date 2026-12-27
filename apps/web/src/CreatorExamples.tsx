import React, { useState } from "react";
import {
  FileSpreadsheet,
  ClipboardCheck,
  CalendarRange,
  Bug,
  ListChecks,
  FileText,
  MessagesSquare,
  ChartNoAxesColumn,
  ClipboardList,
  Inbox,
  Truck,
  MessageSquareText,
  Receipt,
  Scale,
  PackageCheck,
  NotebookPen,
  CalendarCheck,
  Newspaper,
} from "lucide-react";
import { msg } from "./i18n.ts";

const groups = [
  {
    title: "Popular tasks",
    examples: [
      [
        FileSpreadsheet,
        "Check expenses",
        "Check expense tables for duplicate receipts and incorrect totals. Give me a list of exceptions.",
      ],
      [
        ClipboardCheck,
        "Review changes",
        "Review code changes without editing. Rank issues by impact and cite the relevant files and tests.",
      ],
      [
        CalendarRange,
        "Plan events",
        "Turn notes from teams in different time zones into a CSV schedule and call out overlaps.",
      ],
    ],
  },
  {
    title: "Engineering",
    examples: [
      [
        Bug,
        "Reproduce bugs",
        "Turn bug reports and logs into minimal reproduction steps, expected and actual results, and missing evidence.",
      ],
      [
        ListChecks,
        "Plan regression tests",
        "Read a change summary and list regression cases by risk, with inputs and expected results.",
      ],
      [
        FileText,
        "Write release notes",
        "Turn merged changes into release notes for users. Separate fixes from new features and flag migration steps.",
      ],
    ],
  },
  {
    title: "Product & operations",
    examples: [
      [
        MessagesSquare,
        "Analyze feedback",
        "Group feedback by problem. Count distinct reports, cite supporting examples and list open questions.",
      ],
      [
        ChartNoAxesColumn,
        "Review metrics",
        "Compare two periods of metrics. Show absolute and relative changes and flag inconsistent definitions.",
      ],
      [
        ClipboardList,
        "Check a launch plan",
        "Review a launch plan for missing owners, deadlines and dependencies. Return a checklist of unresolved items.",
      ],
    ],
  },
  {
    title: "Customer support",
    examples: [
      [
        Inbox,
        "Triage tickets",
        "Group support tickets by issue, flag duplicates and urgent cases, and suggest a next step for each group.",
      ],
      [
        Truck,
        "Check deliveries",
        "Group delivery records by tracking number. Report conflicting statuses and missing details with source rows.",
      ],
      [
        MessageSquareText,
        "Draft replies",
        "Draft a reply using the ticket and supplied policy. Flag facts to confirm and leave the reply unsent.",
      ],
    ],
  },
  {
    title: "Finance & purchasing",
    examples: [
      [
        Receipt,
        "Reconcile refunds",
        "Deduplicate returns by ID. Set conflicting amounts aside and show the confirmed total and items to check.",
      ],
      [
        Scale,
        "Compare quotes",
        "Compare quotes by item, quantity, currency, taxes and shipping. Flag missing terms before ranking comparable totals.",
      ],
      [
        PackageCheck,
        "Check inventory",
        "Compare counted and recorded stock by item code. List shortages, surpluses and missing counts.",
      ],
    ],
  },
  {
    title: "Office work",
    examples: [
      [
        NotebookPen,
        "Summarize meetings",
        "Turn meeting notes into decisions, action items, owners and deadlines. Mark any missing information.",
      ],
      [
        CalendarCheck,
        "Check meeting times",
        "Convert meeting times with explicit UTC offsets to one time zone. Flag date changes and calculate each overlap in minutes.",
      ],
      [
        Newspaper,
        "Prepare a weekly brief",
        "Combine team updates into a weekly brief. Separate completed work, blockers and next steps, and point to the source of each item.",
      ],
    ],
  },
] as const;

export function CreatorExamples({
  text,
  disabled,
  fill,
  limit,
}: {
  text: string;
  disabled: boolean;
  fill: (s: string) => void;
  limit: number;
}) {
  const [group, select] = useState(0);
  const [last, remember] = useState<{ before: string; after: string }>();
  // Offer a reversible swap only while the exact insertion is untouched.
  const active = last?.after === text;
  const before = active ? last.before : text;
  const prefix = before && !before.endsWith("\n") ? before + "\n" : before;
  const items = groups[group].examples.map(([Icon, title, example]) => ({
    Icon,
    title: msg(title),
    description: msg(example),
  }));
  const tooLong = items.some(
    (item) => prefix.length + item.description.length > limit,
  );
  return (
    <>
      <div
        className="creator-groups"
        role="group"
        aria-label={msg("Examples by type of work")}
      >
        {groups.map(({ title }, i) => (
          <button
            type="button"
            key={title}
            aria-pressed={group === i}
            disabled={disabled}
            onClick={() => select(i)}
          >
            {msg(title)}
          </button>
        ))}
      </div>
      {(text || tooLong) && (
        <div className="creator-example-note">
          <small role="status">
            {tooLong
              ? msg(
                  "Shorten your request to fit another example within 2,000 characters.",
                )
              : active
                ? msg(
                    "Choose another example to switch, or edit the text to keep it.",
                  )
                : msg("An example will be added after your text.")}
          </small>
          {active && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                fill(before);
                remember(undefined);
              }}
            >
              {msg("Undo example")}
            </button>
          )}
        </div>
      )}
      <div className="creator-examples">
        {items.map(({ Icon, title, description }) => {
          const after = prefix + description;
          return (
            <button
              type="button"
              key={title}
              disabled={
                disabled || after.length > limit || text.endsWith(description)
              }
              onClick={() => {
                remember({ before, after });
                fill(after);
              }}
            >
              <Icon size={18} />
              <b>{title}</b>
              <span>{description}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}
