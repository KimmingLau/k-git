import React from 'react';
import ReactDOM from 'react-dom/client';
import { LogPlace } from '../shared/types';
import App from './App';
import MovedNotice from './MovedNotice';
import './styles.css';

/** 这个页面显示在哪里，由扩展写在 <html data-log-place> 上 */
const place = document.documentElement.dataset.logPlace as LogPlace | undefined;

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{place === 'moved' ? <MovedNotice /> : <App inWindow={place === 'window'} />}</React.StrictMode>
);
