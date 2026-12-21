import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { Card, KPIStat } from '@/components/v1-ui/primitives';
import type { MyActivityViewModel } from './my.types';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { MenuSection } from './my-menu-section';

export function MyActivityPageView({ model }: { model: MyActivityViewModel }) {
  const [inbox, ...rest] = model.sections;
  return (
    <div className="tm-my-shell tm-content-enter">
      <div className="tm-my-settings-desktop">
        <div className="tm-desktop-page-head tm-show-desktop">
          <AppBackLink className="tm-desktop-back" fallbackHref="/my">
            <ChevronLeftIcon size={22} strokeWidth={2.5} />
          </AppBackLink>
          <h1 className="tm-text-heading">내 활동</h1>
        </div>
        {inbox ? <MenuSection section={inbox} /> : null}
        <Card pad={16}>
          <div className="tm-my-activity-stats">{model.stats.map((stat) => <KPIStat key={stat.label} {...stat} />)}</div>
        </Card>
        {rest.map((section) => <MenuSection key={section.title} section={section} />)}
      </div>
    </div>
  );
}
