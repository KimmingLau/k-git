import React from 'react';
import { t } from '../shared/i18n';
import { Button } from '../shared/ui';
import { postMessage } from '../shared/vscodeApi';

/** Git Log 移到独立窗口后，底部面板里显示的提示 */
export default function MovedNotice() {
  return (
    <div className="log-moved">
      <span>{t('Git Log is open in a separate window')}</span>
      <Button onClick={() => postMessage({ type: 'closeLogWindow' })}>{t('Move Back Here')}</Button>
    </div>
  );
}
