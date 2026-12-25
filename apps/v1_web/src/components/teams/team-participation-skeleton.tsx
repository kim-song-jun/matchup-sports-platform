/** 탭 안의 불러오는 중 자리. */
export function TeamParticipationSkeleton({ label }: { label: string }) {
  return (
    <div className="tm-team-participation-list" aria-busy="true" aria-label={label}>
      {[0, 1].map((i) => (
        <div key={i} className="tm-review-skeleton tm-team-participation-skeleton" aria-hidden="true" />
      ))}
    </div>
  );
}
