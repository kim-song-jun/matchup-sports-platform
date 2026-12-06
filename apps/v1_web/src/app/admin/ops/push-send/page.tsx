'use client';

import { AdminPageHeader, AdminUnderlineTabs } from '@/components/admin';
import { PushSendForm } from '@/components/admin/push-send-form';
import { PushHistoryView } from '@/components/admin/push-history-view';
import { useState } from 'react';
import { useV1AdminMe } from '@/hooks/use-v1-api';

type PushTabKey = 'send' | 'history';

export default function AdminPushSendPage() {
  const [tab, setTab] = useState<PushTabKey>('send');
  const { data: admin } = useV1AdminMe();
  const canSend = admin?.adminRole === 'owner' || admin?.adminRole === 'ops';
  const activeTab: PushTabKey = canSend ? tab : 'history';

  return (
    <>
      <AdminPageHeader
        eyebrow="운영"
        title="푸시 발송"
      />
      <AdminUnderlineTabs<PushTabKey>
        idPrefix="push"
        ariaLabel="푸시 발송 메뉴"
        items={[
          { key: 'send', label: '발송하기', disabled: !canSend },
          { key: 'history', label: '발송 이력' },
        ]}
        activeKey={activeTab}
        onChange={setTab}
        className="mb-5"
      />
      {canSend && (
        <div
          id="push-panel-send"
          role="tabpanel"
          aria-label="발송하기"
          aria-labelledby="push-tab-send"
          hidden={activeTab !== 'send'}
          className="tm-content-enter"
        >
          <PushSendForm />
        </div>
      )}
      {activeTab === 'history' && (
        <div
          id="push-panel-history"
          role="tabpanel"
          aria-label="발송 이력"
          aria-labelledby="push-tab-history"
          className="tm-content-enter"
        >
          <PushHistoryView />
        </div>
      )}
    </>
  );
}
