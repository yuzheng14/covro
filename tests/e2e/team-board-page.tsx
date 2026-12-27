import { fixturePages } from './team-pages-fixture';
import { TeamReader } from '../../src/web/teams/page-reader';
import { PageContext } from '../../src/web/teams/pages';
import type { TeamPageRequest, TeamPageData } from '../../src/shared/team-pages';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { TeamBoard, type TeamBoardProps } from '../../src/web/teams/TeamBoard';
import { i18n } from '../../src/web/i18n';
import messages from '../../src/web/i18n/locales/en/teamBoard.json';
import '../../src/web/styles.css';

declare global {
  interface Window {
    renderBoard: (team: TeamBoardProps['team']) => void;
    boardCommand: TeamBoardProps['onCommand'];
    openBoardSource: TeamBoardProps['onOpenSource'];
  }
}

i18n.addResourceBundle('en', 'teamBoard', messages);
void i18n.changeLanguage('en');
const host = document.querySelector('dialog')!;
host.showModal();
const root = createRoot(host);
let last: TeamReader | undefined;
window.renderBoard = async (team) => {
  const { overview, read } = fixturePages({
    teams: [team],
    enabled: true,
    unreadCount: 0,
    waitingCount: 0,
    version: 1,
  });
  const reader = new TeamReader(
    async (kind, query) => read({ kind, ...query } as TeamPageRequest) as TeamPageData[typeof kind],
    overview.roots,
  );

  await reader.resume(last);
  last = reader;
  root.render(
    <StrictMode>
      <PageContext.Provider value={reader}>
        <TeamBoard
          overview={overview}
          team={team}
          onCommand={window.boardCommand}
          onOpenSource={window.openBoardSource}
        />
      </PageContext.Provider>
    </StrictMode>,
  );
};
