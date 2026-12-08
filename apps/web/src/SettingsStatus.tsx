import React from "react";
import { CircleAlert, CircleCheck, CircleDashed } from "lucide-react";

const icons = { ready: CircleCheck, attention: CircleAlert, neutral: CircleDashed };

export function SettingsStatus({ tone, children }: { tone: keyof typeof icons; children: React.ReactNode }) {
  const Icon = icons[tone];
  return <span className="settings-status" data-tone={tone}>
    <Icon size={14} aria-hidden="true" />{children}
  </span>;
}
