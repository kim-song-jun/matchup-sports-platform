---
"v1_api": minor
"v1_web": patch
---

푸시 알림을 눌러 들어온 것을 알림마다 기록해 열람률을 잴 수 있게 했어요. 알림함 행에 대응하는 푸시는 링크에 알림 id(`nid`)를 붙여 보내고, 웹은 로그인 상태에서 이를 보면 `POST /notifications/:id/opened` 를 한 번 부른 뒤 주소에서 지우고 GA 에 `notification_open`(알림 종류만)을 남겨요. 서버는 처음 연 시각(`pushOpenedAt`)만 기록하고, 읽지 않은 알림이면 읽음도 함께 처리해요. 남의 알림 id 는 없는 id 와 같이 404 예요.
