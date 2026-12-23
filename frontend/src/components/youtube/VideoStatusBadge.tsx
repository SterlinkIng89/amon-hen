import React from "react";
import { Ban, DollarSign } from "lucide-react";
import { iconSizes } from "../ui/iconSizes";

interface VideoStatusBadgeProps {
  monetizationStatus?:
    "monetized" | "limited" | "demonetized" | "unknown" | string;
  rejectionReason?: string;
  statusIssues?: string[];
  compact?: boolean;
}

const REASON_LABELS: Record<string, string> = {
  copyright: "Copyright claim",
  claim: "Content claim",
  termsofuse: "Terms of use violation",
  inappropriate: "Inappropriate content",
  duplicate: "Duplicate video",
  age_restricted: "Age restricted",
  region_restricted: "Region restricted",
  rejected: "Rejected",
  failed: "Processing failed",
};

export default function VideoStatusBadge({
  monetizationStatus = "monetized",
  rejectionReason = "",
  statusIssues = [],
  compact = false,
}: VideoStatusBadgeProps) {
  let issuesList = [
    ...(rejectionReason ? [rejectionReason] : []),
    ...(statusIssues || []).filter(
      (i) => i.toLowerCase() !== rejectionReason.toLowerCase(),
    ),
  ];

  if (rejectionReason && issuesList.includes("rejected")) {
    issuesList = issuesList.filter((i) => i !== "rejected");
  }

  const uniqueIssues = Array.from(new Set(issuesList));
  const detailedIssues = uniqueIssues
    .map((r) => REASON_LABELS[r.toLowerCase()] || r.replace(/_/g, " "))
    .join(" • ");

  const normalizedStatus = (monetizationStatus || "monetized").toLowerCase();

  let title = "";
  let label = "";
  let colorClass = "";
  let iconType: "yellow" | "red" | null = null;

  if (
    normalizedStatus === "demonetized" ||
    uniqueIssues.includes("copyright") ||
    uniqueIssues.includes("claim") ||
    uniqueIssues.includes("rejected") ||
    uniqueIssues.includes("failed")
  ) {
    colorClass = "text-rose-500 bg-rose-500/10 border-rose-500/30";
    iconType = "red";
    label = "Demonetized";
    title = detailedIssues ? `Demonetized • ${detailedIssues}` : "Demonetized";
  } else if (
    normalizedStatus === "limited" ||
    uniqueIssues.includes("age_restricted") ||
    uniqueIssues.includes("region_restricted")
  ) {
    colorClass = "text-amber-400 bg-amber-400/10 border-amber-400/30";
    iconType = "yellow";
    label = "Limited";
    title = detailedIssues
      ? `Limited monetization • ${detailedIssues}`
      : "Limited monetization";
  } else {
    return null;
  }

  const Icon = iconType === "red" ? Ban : DollarSign;

  return (
    <span
      data-testid="video-status-badge"
      title={title}
      role={compact ? "img" : undefined}
      aria-label={compact ? title : undefined}
      className={`inline-flex items-center justify-center rounded-sm font-medium select-none border transition-colors duration-150 motion-reduce:transition-none shrink-0 text-xs leading-none ${
        compact ? "w-5 h-5" : "gap-1 px-1.5 py-0.5 max-w-full"
      } ${colorClass}`}
    >
      <Icon size={iconSizes.metadata} aria-hidden="true" className="shrink-0" />
      {!compact && <span className="truncate">{label}</span>}
    </span>
  );
}
