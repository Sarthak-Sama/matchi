import { applyRelax } from "../lib/profile";
import type { Profile, Recommendation } from "../lib/types";
import { RelaxList } from "./RelaxList";
import { btn } from "./ui";

export function NothingFitsNotice({
  rec,
  profile,
  disabled,
  onSaveProfile,
  onDetails,
}: {
  rec: Recommendation;
  profile: Profile | undefined;
  disabled: boolean;
  onSaveProfile: (profile: Profile) => void;
  onDetails: () => void;
}) {
  return (
    <div className="mt-5 border border-line bg-warning/40 p-4">
      <p className="font-serif text-xl">Nothing fits every limit yet.</p>
      <RelaxList
        options={rec.relax ?? []}
        anchors={profile?.anchors}
        disabled={disabled}
        onApply={(option) => {
          if (profile) onSaveProfile(applyRelax(profile, option));
        }}
      />
      {rec.shortlist.length === 0 && (
        <p className="mt-3 text-xs text-ink-muted">
          {rec.excluded.nullRent + rec.excluded.nullLifestyle + rec.excluded.missingAccess} areas
          have missing data.
        </p>
      )}
      <button className={`${btn} mt-3`} onClick={onDetails}>
        Edit details
      </button>
    </div>
  );
}
