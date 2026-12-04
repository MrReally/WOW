import type { Projects } from "@sever/contracts";
import { useI18n } from "../../app/i18n.tsx";
import { ResourceTimeline, type TimelineBooking } from "./ResourceTimeline.tsx";

export function ResourceTrack({ model, from, to, onRangeChange, onBookingSelect }: { model: Projects.AvailabilityModelSelectionDTO; from: string; to: string; onRangeChange: (from: string, to: string) => void; onBookingSelect: (entry: TimelineBooking) => void }) {
  const { dateRange } = useI18n();
  const span = Date.parse(to) - Date.parse(from);
  return <div className="bo2-resource-track-scroll"><div className="bo2-resource-track" style={{ minWidth: `${Math.max(1, model.byDay.length) * 130}px` }}>
    <ResourceTimeline model={model} from={from} to={to} onRangeChange={onRangeChange} onBookingSelect={onBookingSelect} />
    <div className="bo2-resource-days">{model.byDay.map(day => <div key={day.from} title={dateRange(day.from, day.to)} style={{ flexBasis: `${Math.max(0, (Date.parse(day.to) - Date.parse(day.from)) / span * 100)}%` }}><span>{dateRange(day.from, day.to)}</span><b>{day.promisable ?? "—"}</b></div>)}</div>
  </div></div>;
}
