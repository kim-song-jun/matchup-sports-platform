import Link from 'next/link';
import { Users } from 'lucide-react';
import { Card } from '@/components/v1-ui/primitives';
import { gaClick } from '@/lib/click-analytics';

/**
 * 팀이 없는 새 가입자에게 먼저 해 볼 일을 안내한다. PC 에서는 배너 밑 띠라 낮게 그린다.
 * 팀 만들기가 주 행동이고, 팀 찾기·매치 둘러보기는 팀 없이도 시작하는 길이라 함께 둔다.
 */
export function HomeStarterCard() {
  return (
    <section aria-label="먼저 해 볼 일" className="tm-home-starter">
      <Card pad={16} style={{ marginBottom: 16 }}>
        <div className="tm-home-starter-row">
          <span className="tm-home-starter-icon" aria-hidden="true"><Users size={22} strokeWidth={1.8} /></span>
          <div className="tm-home-starter-text">
            <div className="tm-text-body-lg">함께 뛸 팀을 만들거나 찾아보세요</div>
            <div className="tm-text-caption">팀 없이도 개인 매치는 바로 할 수 있어요.</div>
          </div>
          <div className="tm-home-starter-actions">
            <Link className="tm-btn tm-btn-sm tm-btn-primary" href="/teams/new" {...gaClick('team_create_start')}>
              팀 만들기
            </Link>
            <Link className="tm-btn tm-btn-sm tm-btn-outline" href="/teams">
              팀 찾기
            </Link>
            <Link className="tm-btn tm-btn-sm tm-btn-outline" href="/matches">
              매치 둘러보기
            </Link>
          </div>
        </div>
      </Card>
    </section>
  );
}
