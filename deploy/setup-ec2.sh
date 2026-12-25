#!/bin/bash
# Teameet EC2 초기 설정 스크립트
# 사용법: ssh ec2-user@<IP> 접속 후 이 스크립트 실행

set -e
umask 077

echo "🚀 Teameet EC2 초기 설정 시작"

write_toss_env() {
  local tmp_env
  tmp_env=$(mktemp)

  awk '!/^(TOSS_CLIENT_KEY|TOSS_SECRET_KEY|TOSS_WEBHOOK_SECRET)=/' deploy/.env > "$tmp_env"

  {
    cat "$tmp_env"
    printf 'TOSS_CLIENT_KEY=%s\n' "${TOSS_CLIENT_KEY:-}"
    printf 'TOSS_SECRET_KEY=%s\n' "${TOSS_SECRET_KEY:-}"
    printf 'TOSS_WEBHOOK_SECRET=%s\n' "${TOSS_WEBHOOK_SECRET:-}"
  } > deploy/.env

  rm -f "$tmp_env"
}

# 1. 시스템 업데이트
echo "📦 시스템 업데이트..."
sudo yum update -y 2>/dev/null || sudo apt-get update -y 2>/dev/null

# 2. Docker 설치
echo "🐳 Docker 설치..."
if ! command -v docker &> /dev/null; then
  sudo yum install -y docker 2>/dev/null || {
    sudo apt-get install -y docker.io
  }
  sudo systemctl start docker
  sudo systemctl enable docker
  sudo usermod -aG docker $USER
  echo "Docker 설치 완료. 재접속 후 docker 명령 사용 가능"
fi

# 3. Docker Compose 설치
echo "🐳 Docker Compose 설치..."
if ! command -v docker-compose &> /dev/null && ! docker compose version &> /dev/null; then
  COMPOSE_VERSION=$(curl -s https://api.github.com/repos/docker/compose/releases/latest | grep '"tag_name"' | sed -E 's/.*"([^"]+)".*/\1/')
  sudo curl -L "https://github.com/docker/compose/releases/download/${COMPOSE_VERSION}/docker-compose-$(uname -s)-$(uname -m)" -o /usr/local/bin/docker-compose
  sudo chmod +x /usr/local/bin/docker-compose
fi

# standalone 바이너리만 깔린 호스트에서는 `docker compose` 가 동작하지 않는다. 프로덕션
# 인스턴스가 정확히 그 상태였고, 그 결과 첫 실배포가 `unknown flag: --project-name` 으로
# 죽었다(2026-08-02) — alpha 인스턴스에는 플러그인이 있어 alpha 검증으로는 잡히지 않았다.
# standalone 바이너리는 플러그인 규약(docker-cli-plugin-metadata)을 그대로 지원하므로
# cli-plugins 에 링크해 두 형태를 모두 성립시킨다. 두 환경의 호출 형태를 같게 맞춰야
# alpha 검증이 프로덕션 동작을 예측할 수 있다.
if ! docker compose version >/dev/null 2>&1 && command -v docker-compose >/dev/null 2>&1; then
  echo "🔗 docker-compose 를 cli-plugin 으로 링크..."
  sudo mkdir -p /usr/local/lib/docker/cli-plugins
  sudo ln -sf "$(command -v docker-compose)" /usr/local/lib/docker/cli-plugins/docker-compose
fi

# 4. Git 설치
echo "📂 Git 설치..."
sudo yum install -y git 2>/dev/null || sudo apt-get install -y git 2>/dev/null
bash "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/scripts/qa/check-git-security.sh"

# 4.1 jq 설치
echo "🧰 jq 설치..."
if ! command -v jq &> /dev/null; then
  sudo yum install -y jq 2>/dev/null || sudo apt-get install -y jq 2>/dev/null
fi

# 5. 프로젝트 클론
echo "📥 프로젝트 클론..."
REPO_URL="https://github.com/kim-song-jun/teameet-sports-platform.git"
APP_DIR="$HOME/teameet"

if [ -d "$APP_DIR" ]; then
  if [ -d "$APP_DIR/.git" ]; then
    echo "프로젝트가 이미 존재합니다. 업데이트합니다..."
    cd "$APP_DIR"
    git pull origin main
  else
    echo "프로젝트 디렉토리가 이미 존재하지만 git 메타데이터가 없습니다. 현재 작업 트리를 그대로 사용합니다."
    cd "$APP_DIR"
  fi
else
  git clone "$REPO_URL" "$APP_DIR"
  cd "$APP_DIR"
fi

# 6. 환경변수 설정
echo "⚙️ 환경변수 설정..."
if [ ! -f deploy/.env ]; then
  cp deploy/.env.prod.example deploy/.env

  # 랜덤 비밀번호 생성
  DB_PASS=$(openssl rand -base64 24 | tr -dc 'a-zA-Z0-9' | head -c 24)
  JWT_SECRET=$(openssl rand -base64 48 | tr -dc 'a-zA-Z0-9' | head -c 48)

  # sed로 값 교체
  sed -i "s/CHANGE_ME_STRONG_PASSWORD/$DB_PASS/" deploy/.env
  sed -i "s/CHANGE_ME_RANDOM_64_CHAR_STRING/$JWT_SECRET/" deploy/.env

  write_toss_env

  echo "✅ 환경변수 자동 생성 완료"
else
  echo "deploy/.env 이미 존재합니다."
fi

if [ "${TOSS_CLIENT_KEY+x}" = "x" ] || [ "${TOSS_SECRET_KEY+x}" = "x" ] || [ "${TOSS_WEBHOOK_SECRET+x}" = "x" ]; then
  write_toss_env
fi

# Auto-set REALTIME_ALLOWED_ORIGINS if not already configured in deploy/.env
if ! grep -q '^REALTIME_ALLOWED_ORIGINS=.' deploy/.env 2>/dev/null; then
  _SETUP_PUBLIC_IP=$(curl -s --connect-timeout 3 http://169.254.169.254/latest/meta-data/public-ipv4 2>/dev/null || echo "")
  if [ -n "$_SETUP_PUBLIC_IP" ]; then
    printf '\nREALTIME_ALLOWED_ORIGINS=http://%s,https://%s\n' "$_SETUP_PUBLIC_IP" "$_SETUP_PUBLIC_IP" >> deploy/.env
    echo "✅ REALTIME_ALLOWED_ORIGINS 자동 설정 완료 ($_SETUP_PUBLIC_IP)"
  fi
fi

chmod 600 deploy/.env

# 7. Docker 빌드 + 실행
echo "🏗️ Docker 빌드 중... (첫 빌드는 5-10분 소요)"
cd "$APP_DIR"

if docker compose version >/dev/null 2>&1; then
  COMPOSE="docker compose"
else
  COMPOSE="docker-compose"
fi

set -a
. ./deploy/.env
set +a

# 운영 DB 는 RDS 다 — docker-compose.prod.yml 에는 DB 컨테이너가 없고 DATABASE_URL 호스트에 기본값도 없다.
case "${V1_DB_HOST:-}" in
  '' | v1_postgres | teameet_v1_postgres | localhost | 127.0.0.1)
    echo "deploy/.env 의 V1_DB_HOST 에 운영 DB(RDS) 호스트를 넣은 뒤 다시 실행하세요 (V1_DB_APP_PASSWORD 도 함께)"
    exit 1
    ;;
esac

sudo docker build -f deploy/Dockerfile.v1-api -t teameet-v1-api .
sudo docker build \
  -f deploy/Dockerfile.v1-web \
  --build-arg NEXT_PUBLIC_API_URL=/api/v1 \
  --build-arg INTERNAL_API_ORIGIN="${V1_INTERNAL_API_ORIGIN:-http://v1_api:8121}" \
  -t teameet-v1-web .

cd deploy
echo "🗄️ DB bootstrap 적용..."
$COMPOSE -f docker-compose.prod.yml run --rm --no-deps -T v1_api sh -c "cd /app/apps/v1_api && ./node_modules/.bin/prisma migrate deploy"
$COMPOSE -f docker-compose.prod.yml run --rm --no-deps -T v1_api sh -c "cd /app/apps/v1_api && node dist/src/tournaments/migration/tournament-award-recipient-backfill.cli.js"

# 10. 전체 스택 시작
# nginx 는 deploy/nginx-live(릴리스와 무관한 런타임 폴더)를 마운트한다. 비어 있으면 docker 가 root 소유의 빈 폴더를
# 만들어 nginx 가 설정 없이 뜨므로 먼저 채운다. 첫 배포(deploy-prod.sh)는 같은 런타임 폴더를 이어 쓴다.
PROD_HOME_DIR="$HOME"
PROD_LIVE_DIR="$APP_DIR"
. ./prod-release-common.sh
install -d -m 755 "$PROD_RUNTIME_NGINX_DIR"
ln -sfn "$PROD_RUNTIME_NGINX_DIR" nginx-live
configure_web_replicas "${V1_WEB_REPLICAS:-}" 1 3500000
sync_prod_nginx_config full
echo "🚀 애플리케이션 스택 시작..."
$COMPOSE -f docker-compose.prod.yml up -d

echo "⏳ V1 API 헬스체크 대기 중..."
for i in $(seq 1 45); do
  if curl -fsS http://localhost:8121/api/v1/health | jq -e '.data.checks.db == true' >/dev/null 2>&1; then
    echo "✅ V1 API 준비 완료"
    break
  fi
  if [ "$i" -eq 45 ]; then
    echo "❌ V1 API가 제시간에 준비되지 않았습니다."
    sudo docker logs teameet_v1_api --tail 120 || true
    exit 1
  fi
  sleep 2
done

if [ "${DEPLOY_SYNC_V1_SEED_DATA:-false}" = "true" ]; then
  echo "🧩 v1 seed sync 실행..."
  sudo docker exec teameet_v1_api sh -c "cd /app/apps/v1_api && ./node_modules/.bin/ts-node prisma/seed.ts"
else
  echo "🧩 DEPLOY_SYNC_V1_SEED_DATA=false 이므로 v1 seed sync를 건너뜁니다."
fi

# 11. 서버 사용량 수집기(infra/monitoring). 이게 빠지면 「수집기 끊김」 긴급 경보가 울린다.
# 숫자가 올라가려면 인스턴스 역할에 PutMetricData 정책이 있어야 한다(infra/monitoring/README.md 설치 순서 3).
echo "📈 서버 사용량 수집기 설치..."
# Node 20 패키지는 Amazon Linux 2023(dnf) 저장소에만 있다. yum(AL2)·apt 기본 저장소의 nodejs 는 20 미만이다.
if ! command -v node >/dev/null 2>&1; then
  command -v dnf >/dev/null 2>&1 || { echo "❌ 수집기에는 Node 20 이상이 필요해요. dnf 가 없는 OS 는 Node 20 을 직접 깐 뒤 다시 실행하세요."; exit 1; }
  sudo dnf install -y nodejs20
fi
sudo bash "$APP_DIR/infra/monitoring/install-collector.sh" --env prod --apply

# 11-1. nginx 로그를 하루 한 번 S3 로 옮기는 타이머(docs/ops/nginx-logs.md). 버킷 이름은 저장소에 두지 않아 환경변수로 받는다.
# 서버 역할에 logs/nginx/prod/ 쓰기 권한이 먼저 있어야 한다.
echo "🗄️ nginx 로그 S3 보관 설치..."
if [ -n "${NGINX_LOG_BUCKET:-}" ]; then
  sudo bash "$APP_DIR/deploy/install-nginx-log-archive.sh" --env prod --bucket "$NGINX_LOG_BUCKET"
else
  echo "⚠️ NGINX_LOG_BUCKET 이 없어 설치하지 않았어요. 로그가 서버에만 쌓여요 — docs/ops/nginx-logs.md 의 설치를 따라 하세요."
fi

# 12. 상태 확인
echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "📊 배포 상태 확인"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
$COMPOSE -f docker-compose.prod.yml ps

echo ""
echo "🏥 헬스체크..."
sleep 3
if curl -fsS http://localhost:8121/api/v1/health | jq -e '.data.checks.db == true' > /dev/null 2>&1 && \
   curl -fsS http://localhost/landing > /dev/null 2>&1 && \
   curl -fsS http://localhost/api/v1/health | jq -e '.data.checks.db == true' > /dev/null 2>&1 && \
   [ "$(curl -sS -o /dev/null -w '%{http_code}' http://localhost/v1/home)" = "308" ]; then
  echo "✅ API 서버 정상"
else
  echo "⚠️ API 서버 응답 대기 중 (1분 후 다시 확인해주세요)"
fi

if curl -sf http://localhost/landing > /dev/null 2>&1 && \
   [ "$(curl -sS -o /dev/null -w '%{http_code}' http://localhost/v1/home)" = "308" ]; then
  echo "✅ 웹 서버 정상"
else
  echo "⚠️ 웹 서버 응답 대기 중"
fi

PUBLIC_IP=$(curl -s http://169.254.169.254/latest/meta-data/public-ipv4 2>/dev/null || echo "YOUR_EC2_IP")
echo ""
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "🎉 Teameet 배포 완료!"
echo ""
echo "  🌐 웹사이트:  http://$PUBLIC_IP"
echo "  🏥 헬스체크:  http://$PUBLIC_IP/api/v1/health"
echo ""
echo "  📋 로그 확인: docker logs teameet_v1_api -f"
echo "  📋 전체 상태: $COMPOSE -f docker-compose.prod.yml ps"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
