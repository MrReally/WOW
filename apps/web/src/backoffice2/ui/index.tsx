import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import "./components.css";

type ButtonVariant = "default" | "primary" | "ghost" | "danger";
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; small?: boolean };

export function Button({ variant = "default", small = false, className = "", type = "button", ...props }: ButtonProps) {
  return <button type={type} className={`bo2-button bo2-button--${variant}${small ? " bo2-button--small" : ""} ${className}`} {...props} />;
}

type PillProps = HTMLAttributes<HTMLSpanElement> & { tone?: "ok" | "risk" | "info" | "mute" | "warn" | "payout" };
export function Pill({ tone = "mute", className = "", ...props }: PillProps) {
  return <span className={`bo2-pill bo2-pill--${tone} ${className}`} {...props} />;
}

export function Card({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={`bo2-card ${className}`} {...props} />;
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <div className="bo2-empty">{children}</div>;
}

type Option = { value: string; label: ReactNode };
type ChoiceProps = { options: Option[]; value: string; onChange: (value: string) => void; label?: string };
export function Segmented({ options, value, onChange, label }: ChoiceProps) {
  return <div className="bo2-segmented" role="group" aria-label={label}>{options.map(option => <button type="button" key={option.value} aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</button>)}</div>;
}
export function Tabs({ options, value, onChange, label }: ChoiceProps) {
  return <div className="bo2-tabs" role="tablist" aria-label={label}>{options.map(option => <button type="button" role="tab" key={option.value} aria-selected={value === option.value} onClick={() => onChange(option.value)}>{option.label}</button>)}</div>;
}
