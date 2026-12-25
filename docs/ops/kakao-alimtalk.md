# 카카오 알림톡 설정 — 푸시가 닿지 않은 회원에게 보내는 경기 안내

## 무엇을 하나

경기 전날 안내와 대회·리그 일정 확정·변경 알림의 푸시가 **웹 구독과 앱 기기 어디에도 닿지 않은** 회원에게만,
같은 내용을 카카오 알림톡으로 한 번 보낸다(Task 20261219 P2-1, 결정 P21=A).

- 보내는 알림: `game_day_before_reminder`(팀 경기 전날), `match_day_before_reminder`(개인 매치 전날),
  `competition_fixture_scheduled`·`competition_fixture_changed`(대회·리그 일정 확정·변경). 다른 알림은 보내지 않는다.
- 받는 사람: 그 알림의 수신 설정(경기 전날·일정은 「경기·대회」, 개인 매치는 「매치」)이 켜져 있고, 휴대폰 번호가 인증돼 있고,
  계정이 활성(정지·탈퇴 대기·탈퇴 아님)인 회원.
- 밤 21시~아침 9시(KST)에는 보내지 않는다. 리마인더 스캔이 쉬는 시간과 같다.
- 실패해도 문자로 대신 보내지 않는다(`disableSms: true`, 결정 P21-fallback=b).
- 알림 행 하나에 한 번만 보낸다. `v1_notifications.alimtalk_attempted_at` 을 조건부 update 로 잡은 쪽만 보내고,
  솔라피 응답 코드(`HTTP상태:솔라피코드`, 예: `200:2000`, `400:ValidationError`, `TIMEOUT`, `NETWORK`)를
  `alimtalk_result_code` 에 남긴다. 번호와 본문은 로그·DB 어디에도 남기지 않는다.
- 알림 설정 화면(`/my/settings/notifications`)에는 푸시 스위치 아래 안내 한 줄과 「경기·대회」를 끄면 알림톡도 오지 않는다는 각주가
  뜬다. 알림톡이 그 회원에게 켜져 있고(`available`), 번호가 인증됐고(`maskedPhone`), 웹 구독·앱 기기가 하나도 없을 때(`hasPushDevice: false`)만
  보인다. 값은 `GET /me/settings` 의 `alimtalk` 이 준다(`alimtalk-settings.service.ts`, 계약은 `docs/api/domains/users.md`).
- 코드: `apps/v1_api/src/notifications/alimtalk/`(발송 판정 `alimtalk.service.ts`, 솔라피 어댑터 `solapi-alimtalk-sender.ts`),
  푸시 결과로 갈라지는 곳은 `WebPushService.sendToUser`.

## 켜지는 조건 — 6개 값이 모두 있어야 한다

| 이름 | 값 | 어디서 |
|---|---|---|
| `SOLAPI_API_KEY` | 솔라피 API 키 | 이미 있음(인증번호 문자와 같은 계정) |
| `SOLAPI_API_SECRET` | 솔라피 API 시크릿 | 이미 있음 |
| `SOLAPI_SENDER_NUMBER` | 등록된 발신번호 | 이미 있음 |
| `SOLAPI_KAKAO_PF_ID` | 카카오톡 채널 발신 프로필 ID(pfId, `KA01PF…`) | 아래 2단계 |
| `SOLAPI_KAKAO_TEMPLATE_DAY_BEFORE` | 「경기 전날 안내」 템플릿 ID(`KA01TP…`) | 아래 3단계 |
| `SOLAPI_KAKAO_TEMPLATE_FIXTURE_SCHEDULE` | 「경기 일정 안내」 템플릿 ID | 아래 3단계 |

하나라도 비면 알림톡만 꺼진다. API·워커가 시작할 때 `Kakao alimtalk not configured (SOLAPI_KAKAO_*) — alimtalk disabled`
경고가 한 번 남고, 알림함과 푸시는 그대로 동작한다.

### alpha 전용 — 수신자 허용 목록

alpha 회원의 번호는 시험 대역(010-0000-xxxx)이지만 언제든 실제 번호가 섞일 수 있어, alpha 는 허용 목록에 있는 번호에만 보낸다.

| 이름 | 값 | 어디서 |
|---|---|---|
| `ALIMTALK_RECIPIENT_ALLOWLIST` | 쉼표로 구분한 번호(`010-1234-5678,01098765432` — 하이픈은 있어도 없어도 같다) | alpha 서버 런타임 env 파일. `docker-compose.alpha.yml` 이 API·워커에 넘긴다 |
| `ALIMTALK_REQUIRE_ALLOWLIST` | `true` | `docker-compose.alpha.yml` 에 박혀 있다(서버 env 파일에 쓰는 값이 아니다) |

- 값이 있으면 그 번호에만 보낸다. 목록 밖 회원은 보내지 않고 `v1_notifications.alimtalk_result_code` 에 `NOT_ALLOWLISTED` 를 남긴다(재처리해도 다시 판정하지 않는다).
  값이 있는데 읽을 번호가 하나도 없으면(`abc` 같은 오타) 아무에게도 보내지 않는다.
- alpha 는 목록이 비어 있으면 알림톡이 통째로 꺼진다(0건, 시작할 때 경고 한 번). 목록을 채워야 켜진다.
- 운영 compose 에는 두 변수 모두 없다 — 운영은 목록 없이 전체 발송이고, 서버 `.env` 에 같은 이름을 써도 컨테이너에 들어가지 않는다.
  `pnpm qa:compose-alimtalk-allowlist`(CI)가 alpha 에는 있고 운영에는 없음을 병합 결과로 검사한다.
- 알림 설정 화면의 안내 줄도 같은 규칙을 따른다 — 목록 밖 번호의 회원에게는 보이지 않는다.

**켜기 전에 끝나야 하는 것:** 처리방침 v1.9 게시(수탁자 솔라피·카카오, 위탁 업무 알림톡 발송, 보내는 항목 휴대폰 번호·경기 정보 — PR #2622),
템플릿 2종 승인. 둘 다 끝나기 전에는 아래 변수를 넣지 않는다.

## 설정 순서 (사용자 작업)

1. **카카오톡 채널 만들기** — 카카오비즈니스에서 「팀밋」 채널을 만들고 프로필 사진·소개를 채운다. 비즈니스 채널 인증이
   필요한지는 2단계에서 솔라피가 안내한다.
2. **솔라피에 채널 연동(발신 프로필 등록)** — 인증번호 문자를 보내는 솔라피 계정 → 카카오 채널 연동. 채널 관리자 휴대폰 인증을
   마치면 발신 프로필 ID(pfId)가 나온다.
3. **템플릿 2종 등록·심사 요청** — 솔라피 콘솔 → 알림톡 템플릿에 아래 문안을 **글자 그대로** 등록한다. 등록 뒤에는 본문·버튼을
   고칠 수 없다(이름만 바뀜). 승인되면 템플릿 ID 를 받는다.
4. **운영 변수 등록** — GitHub 저장소 → Settings → Secrets and variables → Actions → **Variables** 에
   `SOLAPI_KAKAO_PF_ID`, `SOLAPI_KAKAO_TEMPLATE_DAY_BEFORE`, `SOLAPI_KAKAO_TEMPLATE_FIXTURE_SCHEDULE` 를 넣는다(비밀이
   아니라 변수다). 다음 운영 배포(`deploy.yml`)가 Parameter Store `/teameet/prod/env/*` 를 거쳐 서버 `.env` 에 쓰고,
   `v1_api`·`v1_game_operations_worker` 두 컨테이너에 들어간다. 변수를 비우거나 지워도 Parameter Store 의 기존 값이
   다음 배포 때 다시 쓰이므로, 끄는 방법은 아래 「확인·되돌리기」를 따른다.
5. **alpha 에서 한 건 확인** — 아래 순서로 한다. 허용 목록 덕분에 목록에 넣은 번호 말고는 아무에게도 가지 않는다.
   1. alpha 서버 런타임 env 파일(`/home/ec2-user/.teameet-alpha-runtime/.env`)에 `SOLAPI_KAKAO_PF_ID`·`SOLAPI_KAKAO_TEMPLATE_DAY_BEFORE`·
      `SOLAPI_KAKAO_TEMPLATE_FIXTURE_SCHEDULE` 세 줄과 `ALIMTALK_RECIPIENT_ALLOWLIST=<내 번호>` 한 줄을 넣고 `v1_api`·`v1_game_operations_worker`
      를 다시 띄운다(alpha 동기화 스크립트는 자기 키만 다시 쓰므로 이 줄들은 남는다). 목록이 비면 알림톡은 꺼진 채다.
   2. 그 번호로 인증된 alpha 회원이 필요하다. alpha 회원 번호는 모두 시험 대역이라 카카오톡이 없으므로, 시험 계정 하나의 휴대폰 번호를
      내 번호로 바꾸고 문자 인증을 마친다(대역 밖 번호는 실제 인증 문자가 간다). 그 계정에는 웹 구독·앱 기기가 없어야 한다.
   3. 그 계정으로 알림 설정 화면을 열어 안내 줄과 가린 번호(`010-****-1234`)가 보이는지 확인한다. 푸시를 켜면 줄이 사라진다.
   4. 푸시가 없는 상태에서 전날 알림이나 일정 알림을 만들어 알림톡 한 건 수신과 「경기 보기」 버튼 이동을 확인한다.
      목록에 없는 번호의 회원 알림은 가지 않고 `NOT_ALLOWLISTED` 로 남는다.
   5. 끝나면 `ALIMTALK_RECIPIENT_ALLOWLIST` 와 `SOLAPI_KAKAO_*` 세 줄을 지우고 컨테이너를 다시 띄운다.
6. **요금** — 솔라피 결제 방식(충전·후불)과 잔액 알림을 확인한다. 충전식이면 잔액이 떨어질 때 인증번호 문자도 같이 멈춘다.

## 템플릿 문안 (심사용)

공통: 메시지 유형 기본형, 카테고리는 「예약/일정 안내」 계열, 광고·쿠폰·이벤트 문구 없음. 버튼 하나 —
종류 **웹 링크**, 이름 `경기 보기`, 모바일·PC 링크 모두 `https://teameet.co.kr/#{링크}`.
`#{링크}` 에는 앞 `/` 를 뺀 앱 안 경로(예: `team-matches/abc`, `tournaments/123/matches/456`)가 들어간다.
alpha 에서 버튼까지 확인하려면 alpha 도메인으로 별도 템플릿을 등록하거나, 버튼 이동은 운영 도메인으로 간다는 점을 감안한다.

### 1) 경기 전날 안내 → `SOLAPI_KAKAO_TEMPLATE_DAY_BEFORE`

팀 경기 전날(`game_day_before_reminder`)과 개인 매치 전날(`match_day_before_reminder`)이 같이 쓴다.

```
[팀밋] 내일 경기 안내

#{이름} 님, 내일 경기가 있어요.

■ 경기: #{경기명}
■ 일시: #{일시}
■ 장소: #{장소}

출전 명단과 찾아가는 길은 아래 버튼에서 확인해 주세요.

※ 이 메시지는 경기에 참가 신청하신 분께 보내는 안내예요.
```

| 변수 | 들어가는 값 | 예 |
|---|---|---|
| `#{이름}` | 받는 사람 닉네임(없으면 표시 이름, 둘 다 없으면 「회원」) | 한강러너 |
| `#{경기명}` | 팀 경기: `내 팀 vs 상대 팀`, 개인 매치: 매치 제목 | FC 한강 vs 마포 유나이티드 |
| `#{일시}` | KST `월/일 (요일) 시:분` | 12/20 (일) 19:00 |
| `#{장소}` | 장소 이름, 없으면 `미정` | 망원 유수지 풋살장 |
| `#{링크}` | 경기 화면 경로 | team-matches/abc |

### 2) 경기 일정 안내 → `SOLAPI_KAKAO_TEMPLATE_FIXTURE_SCHEDULE`

대회·리그 일정이 처음 정해질 때(`competition_fixture_scheduled`)와 바뀔 때(`competition_fixture_changed`)가 같이 쓴다.

```
[팀밋] 경기 일정 안내

#{이름} 님이 참가하는 경기의 일정이 #{상태}.

■ 대회·리그: #{대회명}
■ 경기: #{경기명}
■ 일시: #{일시}
■ 장소: #{장소}

자세한 대진과 명단은 아래 버튼에서 확인해 주세요.

※ 이 메시지는 대회·리그에 참가 신청하신 분께 보내는 안내예요.
```

| 변수 | 들어가는 값 | 예 |
|---|---|---|
| `#{상태}` | 처음 정해짐 `확정됐어요` / 바뀜 `바뀌었어요` | 바뀌었어요 |
| `#{대회명}` | 대회·리그 이름 | 퀸즈컵 |
| `#{경기명}` | `내 팀 vs 상대 팀`(상대 미정이면 `상대 미정`), 한 번에 여러 경기가 바뀌면 뒤에 ` 외 N경기` | 마포 FC vs 합정 유나이티드 외 1경기 |
| `#{이름}`·`#{일시}`·`#{장소}`·`#{링크}` | 1)과 같음 | |

심사에서 확정·변경을 따로 내라고 하면 두 템플릿으로 나누고 `#{상태}` 를 빼야 한다 — 그때는 코드도 함께 바꾼다.

## 확인·되돌리기

- 보낸 기록: `SELECT alimtalk_result_code, count(*) FROM v1_notifications WHERE alimtalk_attempted_at > now() - interval '30 days' GROUP BY 1;`
  (운영 DB 조회는 읽기 전용 경로로만.) `200:2000` 은 접수, `NOT_ALLOWLISTED` 는 alpha 허용 목록 밖이라 보내지 않은 건,
  그 밖의 코드는 솔라피 콘솔의 발송 결과와 대조한다.
- 끄기(운영): GitHub 변수 `SOLAPI_KAKAO_PF_ID` 를 지우고, Parameter Store `/teameet/prod/env/SOLAPI_KAKAO_PF_ID` 를 지우고,
  서버 `.env` 의 같은 줄을 지운 뒤 `v1_api`·`v1_game_operations_worker` 를 다시 띄운다(세 곳 중 하나라도 남으면 다음 배포에 되살아난다).
  코드 되돌림은 필요 없다. alpha 는 런타임 env 파일의 줄만 지우고 다시 띄운다.
