import { ApiClientError } from "../../lib/api";

interface ErrorCopy {
  readonly message: string;
  readonly recovery: string;
}

const UNCHANGED_RECOVERY = "Your answers are unchanged — try again.";

const API_ERROR_COPY = new Map<string, ErrorCopy>([
  [
    "NETWORK_ERROR",
    {
      message: "The recommendation service could not be reached.",
      recovery: "Your answers are unchanged. Check your connection, then try again.",
    },
  ],
  [
    "NO_ACCESS_STATIONS",
    {
      message: "No station in the data is within walking range of that destination.",
      recovery:
        "Pick the nearest station by name instead of the place itself, and the guide can estimate the ride.",
    },
  ],
  [
    "STATION_NOT_FOUND",
    {
      message: "That destination is not in the transit data.",
      recovery:
        "Choose it again from the suggestions — a shared link can outlive the station record it points at.",
    },
  ],
  [
    "VALIDATION_ERROR",
    {
      message: "One of the answers is out of range.",
      recovery: "Check the arrival time, budget, and maximum commute, then search again.",
    },
  ],
]);

function describeError(error: Error): ErrorCopy {
  if (!(error instanceof ApiClientError)) {
    return { message: error.message, recovery: UNCHANGED_RECOVERY };
  }
  return API_ERROR_COPY.get(error.code) ?? { message: error.message, recovery: UNCHANGED_RECOVERY };
}

export function SearchError({ error }: { readonly error: Error }) {
  const { message, recovery } = describeError(error);

  return (
    <div role="alert" className="mt-6 border border-brick/40 bg-warning px-4 py-3">
      <p className="text-[14px] leading-relaxed font-medium text-brick">{message}</p>
      <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-muted">{recovery}</p>
    </div>
  );
}
