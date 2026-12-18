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
window.renderBoard = (team) =>
  root.render(
    <StrictMode>
      <TeamBoard
        team={team}
        onCommand={window.boardCommand}
        onOpenSource={window.openBoardSource}
      />
    </StrictMode>,
  );
