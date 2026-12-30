<p align="center">
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <strong>한국어</strong>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/covro-logo-dark.svg" />
    <img src="docs/assets/covro-logo.svg" alt="Covro" width="266" height="64" />
  </picture>
</p>

<h1 align="center">컴퓨터에서 하던 Codex 작업을 휴대폰에서 이어 가세요.</h1>

<p align="center">
  <a href="https://github.com/the-shop/mitnc/blob/v1.0/LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-red.svg" alt="License: MITNC-1.0" /></a>
</p>

<p align="center">
  <strong>Covro는 내 컴퓨터에서 직접 호스팅하는 Codex CLI용 웹 UI입니다.</strong><br />
  외출 전에 테스트를 시작하세요. 이동 중에도 휴대폰으로 결과를 확인하고 명령 실행을 허용하거나 수정을 요청할 수 있습니다.
</p>

<p align="center">
  <a href="#get-started">🚀 빠른 시작</a> ·
  <a href="#what-you-can-do">✨ 주요 기능</a> ·
  <a href="#access-from-another-device">📱 휴대폰으로 접속하기</a> ·
  <a href="docs/README.md">📚 가이드</a>
</p>

![컴퓨터와 휴대폰에서 연 동일한 Covro 세션. 컴퓨터에는 코드와 결제 테스트 계획이 나란히 표시됩니다.](docs/assets/workspace.png)

<p align="center">
  <a href="docs/assets/workspace-desktop.png">컴퓨터 화면 보기</a> ·
  <a href="docs/assets/workspace-mobile.png">휴대폰 화면 보기</a>
</p>

<a id="get-started"></a>

## 🚀 시작하기

Covro를 실행할 컴퓨터에 **Node.js 24.x(24.19.0 이상)** 및 **Codex CLI**를 설치하고 Codex에 로그인하세요.

<!-- codex-compatibility:start -->

Codex CLI는 **0.180.0** 버전을 권장합니다. 검증된 버전은 `0.180.0`입니다.

<!-- codex-compatibility:end -->

<a id="npm-installation"></a>

```sh
npm install -g @covro/covro
covro
```

<http://127.0.0.1:8787>을 열고 **프로젝트 추가**를 선택하세요. 프로젝트 폴더 경로를 입력하거나 [Git 저장소를 복제](docs/project-clone.md)한 뒤 “이 프로젝트의 테스트는 어떻게 실행해?”라고 물어보세요.

프로젝트 없이 시작하려면 **프로젝트 미연결** 옆의 **+** 버튼을 누르세요. 첫 메시지를 보낸 후 **Shell** 패널에서 해당 세션의 전용 디렉터리를 기준으로 명령을 실행할 수 있습니다. 나중에 [다른 프로젝트에서 계속](docs/continue-in-project.md#한국어)을 선택하면 기록을 유지한 새 세션이 만들어지고 원래 세션과 파일은 그대로 남습니다.

Covro는 백그라운드에서 실행됩니다. 서비스를 중지하려면 `covro stop`을, 전체 명령 목록을 보려면 `covro --help`를 실행하세요.

<a id="what-you-can-do"></a>

## ✨ 주요 기능

- ⏳ **탭을 닫아도 작업은 계속됩니다.** 나중에 세션을 다시 열어 결과를 확인하거나 추가로 요청할 수 있습니다.
- 🛡️ **승인 요청과 알림을 한곳에서 확인하세요.** 다른 세션의 명령을 허용하거나 거부하고 에이전트 알림에서 원래 메시지로 이동할 수 있습니다. 시스템 알림을 받으려면 브라우저 알림을 켜고 페이지를 온라인 상태로 유지하세요.
- 📖 **파일을 보면서 대화하세요.** 코드, 다이어그램, SVG 이미지, [문서](docs/preview-access.md)를 컴퓨터에서는 대화 옆에, 휴대폰에서는 전체 화면으로 띄울 수 있습니다. 미리보기에서 문서, 이미지, 오디오, 동영상의 원본 파일을 기기에 저장할 수 있습니다.
- 🤝 **여러 세션에 작업을 나눠 맡기세요.** [릴리스 담당 에이전트](docs/managed-mcp.md)가 [실행 중인 버전을 확인](docs/managed-mcp.md#running-instance)하고 다른 세션에 회귀 테스트를 맡기면 원래 대화에서 [질문에 답하고 승인 요청을 검토](docs/managed-mcp.md#review-a-delegated-session)할 수 있습니다. Teams를 켜면 [프로젝트 대화에서 에이전트에게 팀 구성과 지휘를 요청](docs/managed-mcp.md#prepare-a-team-in-the-current-project)하고 업무 분담과 진행 상황, 결과를 확인하거나 리더 세션의 팀 브리핑에서 멤버의 [원래 승인 요청](docs/managed-mcp.md#approvals-and-recovery)을 열 수 있습니다.

<a id="access-from-another-device"></a>

## 📱 다른 기기에서 접속하기

기본 설정에서는 Covro를 실행하는 컴퓨터에서만 접속할 수 있습니다. [Tailscale Serve 또는 Access를 적용한 Cloudflare Tunnel](docs/deployment.md)을 설정하세요. HTTPS 리버스 프록시를 사용한다면 **설정 → 로그인 및 보안**에서 [비밀번호 및 패스키 로그인](docs/login.md)을 켤 수도 있습니다. 사용 중에는 컴퓨터가 절전 모드로 전환되지 않도록 하고 네트워크 연결을 유지하세요.

Covro는 한 사람이 사용하도록 설계되었으며 기존 Codex 로그인 정보와 설정을 그대로 사용합니다. 명령은 해당 컴퓨터에서 실행되며 파일과 인증 정보도 그곳에 보관됩니다. Codex는 설정한 모델 제공업체에 계속 요청을 보냅니다.

## 🔄 업데이트 및 백업

macOS 또는 Linux에서 npm으로 전역 설치했다면 **설정 → 업데이트**에서 안정 버전, 미리 보기 버전(beta), 개발 버전(dev) 중 하나를 선택할 수 있습니다. 자동 업데이트는 기본적으로 꺼져 있습니다. [Covro](docs/distribution.md)와 [Codex CLI](docs/compatibility.md)는 각각 업데이트하세요.

[백업](docs/backups.md)에는 데이터베이스와 서비스 설정만 포함됩니다. 프로젝트 파일, 첨부한 오디오와 동영상, Codex 기록, 인증 정보는 별도로 보관하세요. 이 버전은 DB Schema **22**를 사용합니다. 이전 버전으로 돌아가기 전에 [데이터베이스 호환성](docs/database.md)을 확인하세요.

<a id="documentation"></a>

## 📚 문서

[화면 언어](docs/i18n.md)는 영어, 중국어 간체, 일본어, 한국어 중에서 선택할 수 있습니다.

[전체 가이드](docs/README.md) · [기여하기](docs/contributing.md) · [문제 신고](https://github.com/yuzheng14/covro/issues)

<a id="run-from-source"></a>

<details>
<summary>소스 코드로 실행하기</summary>

위의 필수 항목과 함께 **pnpm 12.11.2**를 설치하세요.

```sh
git clone https://github.com/yuzheng14/covro.git
cd covro
pnpm install --frozen-lockfile
cp config.example.json config.local.json
pnpm build
pnpm start -- --config ./config.local.json
```

개발 중에 변경 사항을 자동으로 반영하려면 마지막 두 명령 대신 `pnpm dev`를 실행하고 <http://127.0.0.1:5173>을 여세요.

</details>

## 라이선스

Covro는 [MIT + NO CLAUDE(MITNC-1.0)](LICENSE) 라이선스에 따라 소스 코드를 공개합니다. 상업적 이용을 허용하며, Anthropic과 제2조에서 정의한 기타 주체는 허가 대상에서 제외합니다. 재배포할 때는 이 제외 조항을 유지해야 합니다. 기존 MIT 라이선스와 제3자 라이선스는 [NOTICE](NOTICE)를 참고하세요.

Covro는 독립 프로젝트이며 OpenAI와 제휴 관계가 없습니다.
