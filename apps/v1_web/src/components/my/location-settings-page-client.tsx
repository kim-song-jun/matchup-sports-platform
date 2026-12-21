'use client';

import { useRef, useState } from 'react';
import { AppBackLink } from '@/components/v1-ui/app-back-link';
import { ChevronLeftIcon } from '@/components/v1-ui/icons';
import { Card } from '@/components/v1-ui/primitives';
import { InfoDisclosure } from '@/components/v1-ui/info-disclosure';
import { useCreateCtaSpace } from '@/components/v1-ui/use-create-cta-space';
import { extractErrorMessage } from '@/lib/error-message';
import { useV1MasterRegions, useV1Profile, useV1ResolveLocation, useV1UpdateMyRegion } from '@/hooks/use-v1-api';
import { toDistrictRegionOptions } from '@/lib/v1-regions';

type LocationStatus = 'idle' | 'requesting' | 'matched' | 'denied' | 'unsupported' | 'unmatched' | 'saved';

export function LocationSettingsPageClient() {
  const fixedCtaRef = useRef<HTMLDivElement>(null);
  useCreateCtaSpace(fixedCtaRef);
  const profile = useV1Profile();
  const regionsQuery = useV1MasterRegions();
  const resolveLocation = useV1ResolveLocation();
  const updateRegion = useV1UpdateMyRegion();
  const regions = toDistrictRegionOptions(regionsQuery.data ?? []);
  const [selectedRegionId, setSelectedRegionId] = useState('');
  const [matchedLabel, setMatchedLabel] = useState<string | null>(null);
  const [status, setStatus] = useState<LocationStatus>('idle');
  const [message, setMessage] = useState('');

  const requestCurrentLocation = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatus('unsupported');
      setMessage('이 브라우저에서는 위치를 확인할 수 없어요. 아래에서 지역을 직접 선택해 주세요.');
      return;
    }

    setStatus('requesting');
    setMessage('현재 위치를 확인하고 있어요.');
    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolveLocation.mutate(
          {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            locationConsentAccepted: true,
          },
          {
            onSuccess: (result) => {
              if (!result.region?.id) {
                setStatus('unmatched');
                setMessage('현재 위치에 맞는 지역을 찾지 못했어요. 아래에서 직접 선택해 주세요.');
                return;
              }

              const label = result.region.parent?.name ? `${result.region.parent.name} ${result.region.name}` : result.region.name;
              setSelectedRegionId(result.region.id);
              setMatchedLabel(label);
              setStatus('matched');
              setMessage(`${label} 지역으로 확인됐어요. 저장하면 팀 목록의 '내 지역'과 팀 만들기 기본 지역으로 사용돼요.`);
            },
            onError: () => {
              setStatus('unmatched');
              setMessage('현재 위치로 지역을 찾지 못했어요. 아래에서 직접 선택해 주세요.');
            },
          },
        );
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) {
          setStatus('denied');
          setMessage('위치 접근이 거부됐어요. 아래에서 지역을 직접 선택해 주세요.');
          return;
        }
        setStatus('unmatched');
        setMessage(
          error.code === error.TIMEOUT
            ? '위치 확인 시간이 초과됐어요. 다시 시도하거나 아래에서 지역을 직접 선택해 주세요.'
            : '현재 위치를 확인할 수 없어요. 아래에서 지역을 직접 선택해 주세요.',
        );
      },
      { enableHighAccuracy: false, maximumAge: 300000, timeout: 8000 },
    );
  };

  const save = () => {
    if (!selectedRegionId) return;
    updateRegion.mutate(
      { regionId: selectedRegionId },
      {
        onSuccess: (result) => {
          setStatus('saved');
          setMatchedLabel(result.region.name);
          setMessage(`${result.region.name} 지역을 추천 기준으로 저장했어요.`);
        },
        onError: (error) => {
          setStatus('unmatched');
          setMessage(extractErrorMessage(error, '활동 지역 저장에 실패했어요.'));
        },
      },
    );
  };

  return (
    <>
      <div className="tm-my-shell tm-my-fixed-cta-shell tm-content-enter">
        <div className="tm-my-location-desktop">
          <div className="tm-desktop-page-head tm-show-desktop">
            <AppBackLink className="tm-desktop-back" fallbackHref={"/my/settings"}>
              <ChevronLeftIcon size={22} strokeWidth={2.5} />
            </AppBackLink>
            <h1 className="tm-text-heading">위치 및 활동 지역</h1>
          </div>
          <Card pad={16}>
            <div className="tm-text-label">현재 활동 지역</div>
            <div className="tm-text-heading" style={{ marginTop: 8 }}>{profile.data?.regionName ?? '지역 미설정'}</div>
            <div className="tm-text-caption" style={{ marginTop: 8 }}>
              팀 찾기·만들기에 쓰여요.
            </div>
          </Card>

          <Card pad={16}>
            <div className="tm-text-body-lg">현재 위치로 찾기</div>
            <div className="tm-text-caption" style={{ marginTop: 4 }}>
              <InfoDisclosure lead="좌표는 한 번만 보내고 저장하지 않아요">
                버튼을 누르면 현재 좌표를 지역 확인 목적으로 팀밋 서버와 카카오에 1회 전송해요.
                좌표 자체는 저장하지 않아요.
              </InfoDisclosure>
            </div>
            <button className="tm-btn tm-btn-md tm-btn-neutral tm-btn-block" style={{ marginTop: 12 }} type="button" onClick={requestCurrentLocation} disabled={status === 'requesting' || resolveLocation.isPending}>
              {status === 'requesting' || resolveLocation.isPending ? '현재 위치 확인 중' : '현재 위치로 지역 찾기'}
            </button>
          </Card>

          <label className="tm-create-field">
            <span className="tm-text-label">활동 지역 직접 선택</span>
            <select className="tm-input" value={selectedRegionId} onChange={(event) => {
              setSelectedRegionId(event.target.value);
              setMatchedLabel(regions.find((region) => region.id === event.target.value)?.name ?? null);
              setStatus('idle');
              setMessage("선택한 지역을 저장하면 팀 목록의 '내 지역'과 팀 만들기 기본 지역으로 사용돼요.");
            }}>
              <option value="">시/군/구 선택</option>
              {regions.map((region) => (
                <option key={region.id} value={region.id}>{region.name}</option>
              ))}
            </select>
          </label>

          <Card pad={16} className="tm-on-tint" style={{ background: status === 'denied' || status === 'unsupported' || status === 'unmatched' ? 'var(--red50)' : 'var(--blue50)' }}>
            <div className="tm-text-label">{matchedLabel ?? '지역을 선택해 주세요'}</div>
            {message ? <div className="tm-text-caption" style={{ marginTop: 4 }}>{message}</div> : null}
          </Card>
        </div>
      </div>
      <div ref={fixedCtaRef} className="tm-fixed-cta tm-my-location-cta">
        <button className="tm-btn tm-btn-lg tm-btn-primary tm-btn-block" type="button" disabled={!selectedRegionId || updateRegion.isPending} onClick={save}>
          {updateRegion.isPending ? '저장 중' : '활동 지역 저장'}
        </button>
      </div>
    </>
  );
}
