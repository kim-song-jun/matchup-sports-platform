#!/usr/bin/env python3
"""배포된 공개 화면에서 로봇은 본문을 제자리에 받고, 사람은 원래 라우트와 프리페치 뼈대를 그대로 받는지 본다. 읽기 전용이다.

    python3 scripts/qa/check-crawler-body.py --origin https://alpha.teameet.co.kr [더 볼 경로 ...]

상세 주소는 공개 API 목록에서 화면마다 하나씩 고른다(alpha 는 사이트맵을 열지 않는다). 하나라도 어긋나거나 고르지 못한
화면이 있으면 종료 코드 1. 「사람 숨음」이 0 인 것은 실패가 아니다 — 데이터가 빨리 온 작은 화면은 사람에게도 바로 나간다.
"""
import argparse
import json
import re
import sys
import time
import urllib.error
import urllib.request
from html.parser import HTMLParser

CRAWLER = 'Mozilla/5.0 (compatible; Yeti/1.1; +https://naver.me/spd)'
PERSON = ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) '
          'Chrome/140.0.0.0 Safari/537.36')
UUID = re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')
LISTS = ['/teams', '/tournaments', '/team-matches', '/matches', '/events', '/notices']
MISSING = '/teams/00000000-0000-4000-8000-000000000000'
SKELETON = 'tm-skeleton-page'
CRAWLER_ROUTE = 'crawler-html'
VOID_TAGS = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'}
UNREAD_TAGS = {'script', 'style', 'template', 'noscript', 'title'}
TEXT_TOLERANCE = 0.1  # 두 요청 사이에 목록이 바뀔 수 있다.


class FirstHtml(HTMLParser):
    """글·h1·JSON-LD 를 제자리(False)와 문서 끝 숨은 조각(True)으로 나눠 센다."""

    def __init__(self, html):
        super().__init__(convert_charrefs=True)
        self.open_tags = []
        self.text = {False: '', True: ''}
        self.h1 = {False: 0, True: 0}
        self.json_ld = {False: 0, True: 0}
        self.segments = 0
        self.feed(html)

    def in_segment(self):
        return any(is_segment for _, is_segment in self.open_tags)

    def handle_starttag(self, tag, attrs):
        if tag in VOID_TAGS:
            return
        attributes = dict(attrs)
        is_segment = tag == 'div' and 'hidden' in attributes and (attributes.get('id') or '').startswith('S:')
        self.segments += is_segment
        self.open_tags.append((tag, is_segment))
        self.h1[self.in_segment()] += tag == 'h1'
        self.json_ld[self.in_segment()] += tag == 'script' and attributes.get('type') == 'application/ld+json'

    def handle_startendtag(self, tag, attrs):
        """`<path/>` 처럼 스스로 닫는 태그는 안에 글이 없다."""

    def handle_endtag(self, tag):
        for index in range(len(self.open_tags) - 1, -1, -1):
            if self.open_tags[index][0] == tag:
                del self.open_tags[index:]
                return

    def handle_data(self, data):
        names = {tag for tag, _ in self.open_tags}
        if 'body' in names and not names & UNREAD_TAGS:
            self.text[self.in_segment()] += re.sub(r'\s+', '', data)


def fetch(url, user_agent, headers=None):
    time.sleep(0.5)  # 짧은 시간에 몰아 부르면 앞단이 403 으로 막는다.
    request = urllib.request.Request(url, headers={'User-Agent': user_agent, **(headers or {})})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, response.read().decode('utf-8', 'replace')
    except urllib.error.HTTPError as error:
        return error.code, ''


def read_api(origin, path):
    status, body = fetch(f'{origin}/api/v1{path}', PERSON)
    if status != 200:
        raise SystemExit(f'공개 API {path} 가 {status} 로 답해서 볼 주소를 고르지 못했어요')
    return json.loads(body)['data']


def detail_paths(origin):
    """화면 이름 → 지금 열려 있는 주소 하나(없으면 None)."""
    def first(items, path_of):
        return next((path_of(item) for item in items), None)

    tournaments = [item for item in read_api(origin, '/tournaments?kind=all&limit=50')['items'] if item['kind'] != 'regular_league']
    completed = [item for item in read_api(origin, '/tournaments?kind=all&status=completed&limit=50')['items']
                 if item['kind'] != 'regular_league']
    leagues = read_api(origin, '/league-matches?limit=50')['items']
    friendlies = [item for item in read_api(origin, '/team-matches?limit=50')['items'] if not item.get('league')]
    paths = {
        '팀 상세': first(read_api(origin, '/teams?limit=1')['items'], lambda item: f"/teams/{item['id']}"),
        '개인 매치 상세': first(read_api(origin, '/matches?limit=1')['items'], lambda item: f"/matches/{item['matchId']}"),
        '팀 매치 상세': first(friendlies, lambda item: f"/team-matches/{item['teamMatchId']}"),
        '공지 상세': first(read_api(origin, '/notices')['notices'], lambda item: f"/notices/{item['noticeId']}"),
        '대회 상세': first(tournaments, lambda item: f"/tournaments/{item['id']}"),
        '대회 대진표': first(tournaments, lambda item: f"/tournaments/{item['id']}/bracket"),
        '대회 결과': first(completed, lambda item: f"/tournaments/{item['id']}/results"),
        '대회 시상': first(completed, lambda item: f"/tournaments/{item['id']}/awards"),
        '대회 경기': None,
        '리그 경기': None,
    }
    for item in tournaments[:5]:
        fixtures = read_api(origin, f"/tournaments/{item['id']}")['fixtures']
        if fixtures:
            paths['대회 경기'] = f"/tournaments/{item['id']}/matches/{fixtures[0]['id']}"
            break
    for item in leagues[:5]:
        fixtures = read_api(origin, f"/league-matches/{item['leagueId']}")['fixtures']
        if fixtures:
            fixture = fixtures[0]
            paths['리그 경기'] = f"/league-matches/{item['leagueId']}/fixtures/{fixture.get('teamMatchId') or fixture['id']}"
            break
    return paths


def judge(crawler, person_html, prefetch):
    person = FirstHtml(person_html)
    problems = []
    if crawler.segments:
        problems.append(f'로봇이 숨은 조각 {crawler.segments}개를 받아요')
    if crawler.h1[False] == 0:
        problems.append('로봇 HTML 에 제자리 h1 이 없어요')
    if crawler.json_ld[False] != sum(person.json_ld.values()):
        problems.append(f'JSON-LD 수가 달라요(로봇 제자리 {crawler.json_ld[False]}, 사람 전체 {sum(person.json_ld.values())})')
    expected = len(person.text[False]) + len(person.text[True])
    if abs(len(crawler.text[False]) - expected) > expected * TEXT_TOLERANCE:
        problems.append(f'본문 글자 수가 달라요(로봇 제자리 {len(crawler.text[False])}, 사람 전체 {expected})')
    if CRAWLER_ROUTE in person_html:
        problems.append('사람에게 로봇용 라우트가 나가요')
    if SKELETON not in prefetch:
        problems.append('사람의 프리페치 응답에 뼈대가 없어요')
    return person, problems


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--origin', default='https://alpha.teameet.co.kr')
    parser.add_argument('paths', nargs='*', help='더 볼 화면의 경로')
    args = parser.parse_args()
    origin = args.origin.rstrip('/')
    failed = False

    details = detail_paths(origin)
    for name, path in details.items():
        if path is None:
            failed = True
            print(f'확인 못 함 {name} · 열려 있는 주소가 없어요')

    for path in [*LISTS, *filter(None, details.values()), *args.paths]:
        crawler_status, crawler_html = fetch(origin + path, CRAWLER)
        person_status, person_html = fetch(origin + path, PERSON)
        _, prefetch = fetch(origin + path, PERSON, {'RSC': '1', 'Next-Router-Prefetch': '1'})
        label = UUID.sub(':id', path)
        if (crawler_status, person_status) != (200, 200):
            failed = True
            print(f'실패 {label} · 상태 코드 로봇 {crawler_status} / 사람 {person_status}')
            continue
        crawler = FirstHtml(crawler_html)
        person, problems = judge(crawler, person_html, prefetch)
        failed = failed or bool(problems)
        print(f"{'실패' if problems else '통과'} {label} · 로봇 제자리 {len(crawler.text[False])}자/숨음 {len(crawler.text[True])}자"
              f' · 사람 제자리 {len(person.text[False])}자/숨음 {len(person.text[True])}자'
              + ''.join(f'\n     - {problem}' for problem in problems))

    status, _ = fetch(origin + MISSING, CRAWLER)
    failed = failed or status != 404
    print(f"{'통과' if status == 404 else '실패'} 없는 팀 주소 · 로봇 상태 코드 {status}")
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
