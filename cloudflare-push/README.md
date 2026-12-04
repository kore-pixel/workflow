# 플래너 서버 푸시 알림 (Cloudflare Workers + D1)

GitHub Pages는 화면 호스팅으로 유지하고, 이 폴더의 Worker가 알림 예약과 Web Push 발송을 담당합니다.

## 1. 준비
- Cloudflare 계정
- Node.js가 설치된 PC
- 현재 GitHub Pages 사이트 주소 (예: `https://계정명.github.io` 또는 사용자 지정 도메인)
- 앱에서 Microsoft 로그인이 설정되어 있어야 합니다. Worker는 Microsoft Graph `/me`로 로그인 사용자를 확인합니다.

## 2. D1 데이터베이스 만들기
이 폴더(`cloudflare-push`)에서 터미널을 열고 실행합니다.

```bash
npm install
npx wrangler login
npx wrangler d1 create planner-push-db
```

명령 결과에 나온 `database_id`를 `wrangler.toml`의 `database_id = "..."`에 붙여 넣습니다.
그다음 테이블을 만듭니다.

```bash
npx wrangler d1 migrations apply planner-push-db --remote
```

## 3. VAPID 키 생성 및 비밀키 등록
웹 푸시 발송 서버의 키 쌍입니다. 개인키는 절대 GitHub에 올리면 안 됩니다.

```bash
npx web-push generate-vapid-keys
```

출력된 Public Key는 `wrangler.toml`의 `VAPID_PUBLIC_KEY`에 넣습니다.
Private Key는 다음 명령으로 Cloudflare Secret에 등록합니다.

```bash
npx wrangler secret put VAPID_PRIVATE_KEY
```

프롬프트에 Private Key를 붙여 넣습니다. `VAPID_SUBJECT`는 연락 가능한 이메일을 `mailto:주소` 형식으로 설정합니다. `ALLOWED_ORIGIN`은 `https://계정명.github.io`처럼 도메인 Origin만 입력합니다(저장소 경로는 넣지 않음).

## 4. Worker 배포

```bash
npx wrangler deploy
```

배포 결과의 주소는 보통 `https://planner-push-worker.<계정>.workers.dev` 형태입니다.

## 5. GitHub Pages 앱 연결
GitHub 저장소의 `config.js`에서 다음 값을 채웁니다.

```js
pushApiUrl: "https://planner-push-worker.<계정>.workers.dev"
```

이 주소는 Worker 배포 결과와 정확히 일치해야 합니다. 수정한 `config.js`, `app.js`, `core.js`, `sync.js`, `sw.js`를 GitHub 저장소에 반영합니다.

## 6. 사용
1. GitHub Pages 앱을 HTTPS로 엽니다.
2. 설정에서 Microsoft 로그인을 합니다.
3. 할 일 화면에서 `알림 허용`을 눌러 브라우저 알림과 푸시 구독을 허용합니다.
4. 할 일에 미래 시각의 알림을 지정해 저장합니다.
5. 테스트할 때는 2~3분 뒤로 설정하고 앱을 닫아 확인합니다.

## 동작 및 주의
- Cron Trigger가 1분마다 실행되므로 알림은 설정 시각보다 최대 약 1분 늦을 수 있습니다. Cloudflare Cron은 UTC 기준으로 실행하지만 이 Worker는 UTC epoch timestamp를 비교하므로 한국 시간 변환은 브라우저에서 처리합니다.
- 푸시 전달은 브라우저/운영체제의 알림 권한, 절전 정책, 네트워크 상태 및 푸시 서비스에 영향을 받으므로 초 단위 정시 도착을 보장하지 않습니다.
- 웹 푸시는 HTTPS와 Service Worker가 필요합니다. GitHub Pages는 HTTPS를 지원합니다.
- 현재 구현은 Microsoft 로그인 계정의 기기 구독에 알림을 보냅니다. 같은 계정으로 여러 기기에서 `알림 허용`을 누르면 해당 기기들이 수신 대상이 됩니다.
- 앱의 기존 로컬 알림 데이터는 자동으로 서버에 일괄 업로드되지 않습니다. 각 기기에서 한 번 `알림 허용`을 눌러 구독 등록 및 예약을 동기화하세요.
- Worker API는 Microsoft Graph 액세스 토큰으로 사용자 신원을 확인합니다. `sync.js`에 `User.Read` 권한을 추가했으므로 Microsoft 로그인 시 권한 동의가 다시 표시될 수 있습니다.
- `ALLOWED_ORIGIN`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`가 올바르게 설정되어야 합니다. 개인키는 `wrangler secret`으로만 보관하세요.
