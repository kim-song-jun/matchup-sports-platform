'use client';

import type { ReactNode } from 'react';
import { useId, useState } from 'react';
import { InfoCircleIcon } from './icons';

type InfoDisclosureProps = {
  /** 한 줄 안내. 끝에 ⓘ 버튼이 붙는다. */
  lead: ReactNode;
  /** ⓘ 를 누르면 줄 아래에 펼쳐지는 고지 문장. */
  children: ReactNode;
  /** 버튼의 접근 이름. */
  label?: string;
};

/**
 * 한 줄 안내 뒤에 붙는 ⓘ 정보 버튼. 누르면 줄 아래에 고지 문장이 펼쳐진다.
 * 버튼은 44×44 누름 영역을 갖지만 음수 여백으로 줄 높이는 늘리지 않는다(.tm-info-disclosure-trigger).
 */
export function InfoDisclosure({ lead, children, label = '자세히 보기' }: InfoDisclosureProps) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();

  return (
    <>
      <div className="tm-info-disclosure-line">
        <span>{lead}</span>
        <button
          type="button"
          className="tm-info-disclosure-trigger"
          aria-label={label}
          aria-expanded={open}
          aria-controls={open ? bodyId : undefined}
          onClick={() => setOpen((value) => !value)}
        >
          <InfoCircleIcon size={16} strokeWidth={2} />
        </button>
      </div>
      {open ? (
        <div id={bodyId} className="tm-info-disclosure-body tm-text-micro">
          {children}
        </div>
      ) : null}
    </>
  );
}
