import Link from 'next/link';
import {
  CalendarDays,
  Award,
  Ban,
  Bell,
  ClipboardList,
  Dumbbell,
  FileText,
  KeyRound,
  LucideProps,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Moon,
  Pencil,
  Plus,
  Send,
  Settings,
  ShieldCheck,
  Smartphone,
  Star,
  UserCheck,
  Users,
  ListOrdered,
} from 'lucide-react';
import { ChevronRightIcon } from '@/components/v1-ui/icons';
import { Card } from '@/components/v1-ui/primitives';
import type { MyMenuSection } from './my.types';

/** Lucide 아이콘 이름 → 컴포넌트 매핑. view-model의 icon 문자열을 참조함. */
const MENU_ICON_MAP: Record<string, React.ComponentType<LucideProps>> = {
  MessageCircle,
  CalendarDays,
  Award,
  ListOrdered,
  ClipboardList,
  Plus,
  Users,
  Star,
  Dumbbell,
  Settings,
  MapPin,
  Ban,
  Bell,
  Moon,
  FileText,
  KeyRound,
  LogOut,
  Mail,
  Pencil,
  Send,
  ShieldCheck,
  UserCheck,
  Smartphone,
};

export function MenuSection({ section }: { section: MyMenuSection }) {
  return (
    <section>
      <h2 className="tm-my-section-label">{section.title}</h2>
      <Card pad={0}>
        {section.items.map((item) => {
          const IconComponent = MENU_ICON_MAP[item.icon];
          return (
            <Link key={item.label} className={item.sub ? 'tm-my-menu-row' : 'tm-my-menu-row tm-my-menu-row-single'} href={item.href}>
              {/* Lucide 아이콘: 단일 글자 모노그램 대체. 의미 있는 시각 단서 제공.
                  2026-08-11: 배경(.tm-my-menu-icon = --grey150, 무채색)은 이미 통일돼
                  있었는데 아이콘 색만 --blue500라 타일마다 "파랑+회색이 섞인" 것처럼
                  보였다(사용자 라이브 지적) — 진짜 경고가 아닌 순수 내비게이션 메뉴라
                  아이콘도 배경과 같은 무채색 계열로 통일한다. */}
              <span className="tm-my-menu-icon" aria-hidden="true">
                {IconComponent ? (
                  <IconComponent size={18} strokeWidth={1.75} color="var(--text-strong)" />
                ) : item.icon}
              </span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span className="tm-text-body" style={{ color: 'var(--text-strong)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  {item.label}
                  {item.badge ? (
                    <span className="tm-badge tm-badge-blue" aria-label={item.badgeLabel ?? `${item.badge}건`}>{item.badge}</span>
                  ) : null}
                </span>
                {item.sub ? <span className="tm-text-caption" style={{ marginTop: 2, display: 'block' }}>{item.sub}</span> : null}
              </span>
              <ChevronRightIcon size={17} stroke="var(--text-caption)" strokeWidth={2} />
            </Link>
          );
        })}
      </Card>
    </section>
  );
}
