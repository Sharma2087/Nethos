// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import './theme.css';
import './section-colors.css';
import './rich-replies.css';
import './sky-themes.css';
import './threads.css';
import './views/tools.css';
import './views/health.css';
import './views/overview-focus.css';
import './views/home.css';
import './views/commit-status.css';
import './project-workspace.css';
import { applyAppearance, cachedAppearance } from './appearance';

import { upgradePreferences } from './upgrade';

try { upgradePreferences(localStorage); } catch { /* Storage may be disabled. */ }
if (navigator.userAgent.includes('Electron')) document.documentElement.classList.add('is-electron');
// The cached look, before the first frame, so a dark or glass window never flashes light.
applyAppearance(cachedAppearance());
createRoot(document.getElementById('root')!).render(<App />);
