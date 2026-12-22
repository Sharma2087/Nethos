// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useId } from 'react';
import { serviceNames } from '../../../src/core/tools-discovery';
import type { widgetDefaultOptions } from '../toolConnectionDiscovery';

type Props = {
  choice: NonNullable<ReturnType<typeof widgetDefaultOptions>>;
  disabled?: boolean;
  checking?: boolean;
  error?: string;
  onChange: (route: string) => void;
};

/** Select a route for future widgets. Only a separate preview or read can access data. */
export function WidgetDefaultSelect({choice, disabled, checking, error, onChange}: Props) {
  const hint = useId();
  const {service, selected, unavailable, options} = choice;
  const missing = selected === 'claude' ? 'Claude' : selected === 'codex' ? 'Codex' : 'Saved connection';
  const warn = unavailable && !checking;
  return <div className="service-default">
    <label>Widget default
      <select className="field" value={selected} disabled={disabled}
        aria-label={'Default for new ' + serviceNames[service] + ' widgets'}
        aria-describedby={warn || error ? hint : undefined}
        onChange={event=>onChange(event.target.value)}>
        <option value="">Automatic</option>
        {unavailable && <option value={selected} disabled>{missing} · {checking ? 'Checking…' : 'Unavailable'}</option>}
        {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </label>
    {(warn || error) && <span id={hint} role={error ? 'alert' : 'status'}>
      {error || (options.length ? 'Choose another source or reset to Automatic.' : 'Reset to Automatic or check the connection.')}
    </span>}
  </div>;
}
