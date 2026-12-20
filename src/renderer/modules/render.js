import { state, WEEK_DAYS, ROMAN } from './state.js';
import { saveState } from './store.js';
import { escHtml, fmtDate, fmtDisplayDate, minsToHHMM } from './utils.js';
import { calcDayTotalMins, updateSummary } from './summary.js';
import { showToast } from './toast.js';
// Circular imports — resolved at call time (runtime only, not load time)
import { openEntryModal } from './entry-modal.js';
import { showEntryContextMenu } from './context-menu.js';
import { toggleEntryStarred, toggleEntryLogged } from './star.js';
import { openDayQuickView } from './report.js';
import { showEntryQuickView } from './context-menu.js';
import { getTypeById } from './ticket-types.js';
import { getLeaveLabel, resolveLeaveTypeId, populateLeaveSelect } from './leave-types.js';
import { isFeatureEnabled, ask, askWithModel, getProvider } from './ai.js';

let weekTransitionDir = null;

export function setWeekTransitionDir(v) { weekTransitionDir = v; }

export function renderAll() {
    renderDays();
    updateSummary();
}

export function renderDays() {
    const container = document.getElementById('days-container');
    container.innerHTML = '';
    state.days.forEach((day, i) => {
        container.appendChild(buildDayCard(day, i));
    });
    if (weekTransitionDir) {
        container.classList.remove('week-slide-left', 'week-slide-right');
        void container.offsetWidth;
        container.classList.add(`week-slide-${weekTransitionDir}`);
        container.addEventListener('animationend', () => {
            container.classList.remove('week-slide-left', 'week-slide-right');
        }, { once: true });
    }
}

export function buildProgressRing(dayNumber, totalMins, isHoliday) {
    const targetMins = state.dailyTargetMins || 480;
    const r = 16;
    const circ = +(2 * Math.PI * r).toFixed(2);
    const pct = isHoliday ? 0 : Math.min(totalMins / targetMins, 1);
    const offset = +(circ * (1 - pct)).toFixed(2);

    let strokeColor, trackColor, textColor;
    if (isHoliday) {
        strokeColor = 'var(--warning)';
        trackColor = 'rgba(251,191,36,0.15)';
        textColor = 'var(--warning)';
    } else if (pct === 0) {
        strokeColor = 'transparent';
        trackColor = 'var(--border)';
        textColor = 'var(--text-secondary)';
    } else if (pct < 0.8) {
        strokeColor = 'var(--warning)';
        trackColor = 'var(--border)';
        textColor = 'var(--text-secondary)';
    } else if (pct < 1) {
        strokeColor = 'var(--success)';
        trackColor = 'var(--border)';
        textColor = 'var(--text-secondary)';
    } else {
        strokeColor = '#4ade80';
        trackColor = 'rgba(74,222,128,0.12)';
        textColor = '#4ade80';
    }

    let tooltip = '';
    if (!isHoliday) {
        const remaining = targetMins - totalMins;
        if (totalMins === 0) {
            const th = Math.floor(targetMins / 60), tm = targetMins % 60;
            tooltip = tm > 0 ? `${th}h ${tm}m remaining` : `${th}h remaining`;
        } else if (remaining > 0) {
            const rh = Math.floor(remaining / 60), rm = remaining % 60;
            tooltip = rm > 0 ? `${rh}h ${rm}m remaining` : `${rh}h remaining`;
        } else if (remaining === 0) {
            tooltip = 'Target met!';
        } else {
            const oh = Math.floor(-remaining / 60), om = (-remaining) % 60;
            tooltip = om > 0 ? `${oh}h ${om}m over target` : `${oh}h over target`;
        }
    }

    return `<div class="day-progress-ring" title="${tooltip}">
      <svg width="38" height="38" viewBox="0 0 38 38">
        <circle cx="19" cy="19" r="${r}" fill="none" style="stroke:${trackColor}" stroke-width="3"/>
        <circle cx="19" cy="19" r="${r}" fill="none" class="progress-ring-circle" style="stroke:${strokeColor}; --circ:${circ}; --offset:${offset};"
          stroke-width="3" stroke-linecap="round" transform="rotate(-90 19 19)"/>
        <text x="19" y="19" text-anchor="middle" dominant-baseline="central"
          style="font-size:11px;font-weight:700;fill:${textColor};font-family:inherit">${dayNumber}</text>
      </svg>
    </div>`;
}

export function buildGroups(entries) {
    const groups = [];
    const visited = new Set();

    entries.forEach((e, i) => {
        if (visited.has(i)) return;

        if (!e.groupId) {
            groups.push({ type: 'normal', items: [e], indices: [i] });
            visited.add(i);
        } else {
            const grpEntries = [];
            const grpIndices = [];
            entries.forEach((e2, j) => {
                if (e2.groupId === e.groupId) {
                    grpEntries.push(e2);
                    grpIndices.push(j);
                    visited.add(j);
                }
            });
            groups.push({
                type: grpEntries.length > 1 ? (e.groupType || 'normal') : 'normal',
                items: grpEntries,
                indices: grpIndices
            });
        }
    });

    return groups;
}

export function cleanupOrphanedGroups(entries) {
    if (!entries || entries.length === 0) return false;
    const counts = new Map();
    entries.forEach(e => {
        if (e.groupId) counts.set(e.groupId, (counts.get(e.groupId) || 0) + 1);
    });
    let changed = false;
    entries.forEach(e => {
        if (e.groupId && counts.get(e.groupId) < 2) {
            delete e.groupId;
            delete e.groupType;
            changed = true;
        }
    });
    return changed;
}

export function buildEntriesHTML(entries, dayIdx) {
    if (!entries || entries.length === 0) {
        if (state.days[dayIdx] && state.days[dayIdx].isHoliday) return '';
        return `<div class="no-entries-msg">No entries yet. Click "Add Entry" to begin.</div>`;
    }

    const groups = buildGroups(entries);
    let htmlFragments = [];
    let rowIndex = 0;

    groups.forEach((group, gi) => {
        const roman = ROMAN[gi] + '.';
        const isMulti = group.items.length > 1;

        const groupTotalMins = group.items.reduce((sum, e) => sum + (e.hh || 0) * 60 + (e.mm || 0), 0);
        const groupTotalStr = minsToHHMM(groupTotalMins);

        const rowsHtml = group.items.map((e, itemIdx) => {
            const actualOriginalIndex = group.indices[itemIdx];
            const isFirst = itemIdx === 0;
            const isLast = itemIdx === group.items.length - 1;

            const rStr = isFirst ? roman : '';

            let tktStr = (e.ticket || '');
            const typeObj = getTypeById(e.type);
            const ticketColor = typeObj ? typeObj.color : 'var(--entry-ticket-color)';
            let ticketHtml;
            if (e.noTicket) {
                ticketHtml = `<span class="entry-ticket entry-no-ticket-label">NO TICKET</span>`;
            } else {
                ticketHtml = `<span class="entry-ticket" style="color:${ticketColor}">${escHtml(tktStr || '—')}</span>`;
                if (group.type === 'ticket_group' && !isFirst) {
                    ticketHtml = `<span class="entry-ticket text-muted entry-grouped-hint">${escHtml(tktStr || '—')}</span>`;
                }
            }

            const hhmm = `${String(e.hh || 0).padStart(2, '0')}:${String(e.mm || 0).padStart(2, '0')}`;
            const showBadge = typeObj?.hasPrefix === true;
            const badgeLabel = showBadge ? typeObj.label : '';

            let showDesc = true;
            if (group.type === 'desc_group' && !isLast) {
                showDesc = false;
            }

            let descHtml = `<span class="entry-desc">${escHtml(e.desc || '')}</span>`;
            if (!showDesc) {
                descHtml = `<span class="entry-desc text-muted entry-grouped-hint">↳ Grouped below</span>`;
            }

            const starClass = e.starred ? 'starred' : '';
            const starIcon  = e.starred ? 'bi-star-fill' : 'bi-star';
            const loggedClass = e.logged ? 'logged' : '';
            const loggedIcon  = e.logged ? 'bi-journal-check' : 'bi-journal';
            const loggedTitle = e.logged ? 'Logged to timesheet — click to unmark' : 'Mark as logged to timesheet';

            const rowI = rowIndex++;
            return `
    <div class="entry-row${e.isScheduled ? ' entry-scheduled' : ''}${e.noTicket ? ' entry-no-ticket' : ''}${e.logged ? ' entry-logged' : ''}${e.loggedUpdated ? ' entry-logged-updated' : ''}" style="--i:${rowI}" data-day="${dayIdx}" data-entry="${actualOriginalIndex}" data-group-idx="${gi}" data-item-idx="${itemIdx}" data-group-type="${group.type}">
      <span class="drag-handle" title="Drag to reorder"><i class="bi bi-grip-vertical"></i></span>
      <span class="entry-num entry-num-roman">${rStr}</span>
      ${ticketHtml}
      <span class="entry-hours">${hhmm}</span>
      ${showBadge ? `<span class="entry-type-badge">${escHtml(badgeLabel)}</span>` : ''}
      ${e.recurringId ? '<span class="entry-recurring-badge" title="Recurring task"><i class="bi bi-arrow-repeat"></i></span>' : ''}
      ${e.isScheduled ? '<span class="entry-scheduled-badge" title="Scheduled task"><i class="bi bi-clock"></i></span>' : ''}
      ${descHtml}
      <div class="ms-auto d-flex align-items-center gap-1">
        <button class="entry-btn-logged ${loggedClass}" title="${loggedTitle}"><i class="bi ${loggedIcon}"></i></button>
        <button class="entry-btn-star ${starClass}" title="${e.starred ? 'Unstar' : 'Star'}"><i class="bi ${starIcon}"></i></button>
      </div>
      ${e.loggedUpdated ? '<span class="entry-updated-label">edited</span>' : ''}
    </div>`;
        }).join('');

        htmlFragments.push(`<div class="entry-group${isMulti ? ' entry-group-multi' : ''}" data-group-idx="${gi}">
  ${rowsHtml}
  <div class="entry-group-total" title="${isMulti ? 'Group total' : 'Time'}">${groupTotalStr}</div>
</div>`);
    });

    return htmlFragments.join('');
}

export function buildDayCard(day, dayIdx) {
    const dayName = WEEK_DAYS[dayIdx];
    const displayDate = fmtDisplayDate(day.date);
    const totalMins = calcDayTotalMins(day);
    const totalHrsStr = minsToHHMM(totalMins);

    const wrap = document.createElement('div');
    wrap.className = 'day-card';
    wrap.id = `day-card-${dayIdx}`;

    let topRightBadge = '';
    if (day.isHoliday) {
        topRightBadge = `<span class="day-holiday-badge"><i class="bi bi-umbrella me-1"></i>${escHtml(getLeaveLabel(day))}</span>`;
    } else if (totalMins > 0) {
        topRightBadge = `<span class="day-hours-total">${totalHrsStr} hrs</span>`;
    } else {
        topRightBadge = `<span class="day-hours-total zero">No entries</span>`;
    }

    const targetMins = state.dailyTargetMins || 480;
    let statusBadge = '';
    if (day.expanded && !day.isHoliday) {
        const remaining = targetMins - totalMins;
        let label, color;
        if (totalMins === 0) {
            const th = Math.floor(targetMins / 60), tm = targetMins % 60;
            label = tm > 0 ? `${th}h ${tm}m left` : `${th}h left`;
            color = 'var(--text-secondary)';
        } else if (remaining > 0) {
            const rh = Math.floor(remaining / 60), rm = remaining % 60;
            label = rm > 0 ? `${rh}h ${rm}m left` : `${rh}h left`;
            color = totalMins / targetMins < 0.8 ? 'var(--warning)' : 'var(--success)';
        } else if (remaining === 0) {
            label = 'Finished';
            color = '#4ade80';
        } else {
            const oh = Math.floor(-remaining / 60), om = (-remaining) % 60;
            label = om > 0 ? `+${oh}h ${om}m OT` : `+${oh}h OT`;
            color = '#4ade80';
        }
        statusBadge = `<span class="day-status-badge" style="color:${color}">${label}</span>`;
    }

    wrap.innerHTML = `
    <div class="day-card-header" data-day="${dayIdx}">
      <div class="day-badge">
        ${buildProgressRing(dayIdx + 1, totalMins, day.isHoliday)}
        <div>
          <div class="day-name">${dayName}</div>
          <div class="day-date">${displayDate}</div>
          ${statusBadge}
        </div>
      </div>
      <div class="day-controls">
        ${day.notes ? `<span class="day-notes-indicator" title="Has notes"><i class="bi bi-journal-text"></i></span>` : ''}
        ${totalMins > 0 && !day.isHoliday ? `<button class="day-quick-view-btn" title="Quick View Entries"><i class="bi bi-eye"></i></button>` : ''}
        ${topRightBadge}
        <button class="day-toggle-btn" title="${day.expanded ? 'Collapse' : 'Expand'}">
          <i class="bi bi-chevron-${day.expanded ? 'up' : 'down'}"></i>
        </button>
      </div>
    </div>
    <div class="day-card-body ${day.expanded ? '' : 'collapsed'}" id="day-body-${dayIdx}">
      <div class="holiday-check-wrap">
        <input type="checkbox" id="holiday-${dayIdx}" data-day="${dayIdx}" ${day.isHoliday ? 'checked' : ''} />
        <label for="holiday-${dayIdx}">Mark as Holiday / Leave</label>
        <select id="holiday-label-${dayIdx}" data-day="${dayIdx}" data-role="holiday-label" class="form-select dark-input ms-2"
          style="max-width:200px;display:${day.isHoliday ? 'block' : 'none'}">
        </select>
      </div>
      ${day.isHoliday ? '' : `<div class="add-entry-row">
        <button class="add-entry-btn" data-day="${dayIdx}">
          <i class="bi bi-plus-circle"></i> Add Entry
        </button>
        <button class="day-notes-open-btn${day.notes ? ' has-notes' : ''}" data-day="${dayIdx}" title="${day.notes ? 'View/Edit Notes' : 'Add Notes'}">
          Notes
        </button>
      </div>`}
      <div class="entries-list${day.entries && day.entries.length > 0 ? ' has-entries' : ''}" id="entries-${dayIdx}" ${day.isHoliday ? 'style="opacity:0.4;pointer-events:none"' : ''}>
        ${buildEntriesHTML(day.entries, dayIdx)}
    </div>
  `;

    populateLeaveSelect(wrap.querySelector(`#holiday-label-${dayIdx}`), resolveLeaveTypeId(day));

    return wrap;
}

let _dayNotesModal = null;
let _dayNotesIdx = -1;

function stripAiPreamble(text) {
    const lines = text.trim().split('\n');
    const preambleRe = /^(sure[,.]|here is|here's|certainly|of course|below is|the improved|improved version)/i;
    // Only drop leading preamble lines; preserve blank lines that separate sections
    let start = 0;
    while (start < lines.length && preambleRe.test(lines[start].trim())) start++;
    return lines.slice(start).join('\n').trim();
}

function cleanMarkdown(text) {
    return text
        .replace(/^#+\s*/gm, '')
        .replace(/\*\*([^*\n]+)\*\*/g, '$1')
        .replace(/\*([^*\n]+)\*/g, '$1')
        .replace(/`([^`\n]+)`/g, '$1');
}

async function fixGrammarLines(text, pastTense) {
    const trimmed = text.trim();
    if (!trimmed) return '';
    const prompt = pastTense
        ? `Fix grammar and change verbs to simple past tense in these standup lines.\n` +
          `Rules:\n` +
          `- Each line starts with "- TICKET-ID description". Keep "- TICKET-ID" exactly, only fix the description part.\n` +
          `- Ticket IDs (e.g. JIRA-227, TM-99) are reference codes, NOT places or people.\n` +
          `- Use simple past tense: "Meet" → "Met", "Work on" → "Worked on". Do NOT write "In the past..." or add any extra words.\n` +
          `- Keep descriptions short and concise — same length as input.\n` +
          `- No markdown. Return only the corrected lines.\n\n${trimmed}`
        : `Fix grammar only. Keep all ticket IDs and names exactly as written. ` +
          `Keep descriptions concise. No markdown. Return only the corrected lines.\n\n${trimmed}`;
    const raw = getProvider() === 'local'
        ? await askWithModel(prompt, null, 'qwen2.5:0.5b')
        : await ask(prompt, null);
    return raw ? cleanMarkdown(stripAiPreamble(raw)) : trimmed;
}

async function enhanceStandupNotes(text) {
    const HEADERS = ['Yesterday:', 'Today:', 'Questions/Comments:'];
    const order = [];
    const sections = {};
    let cur = null;

    for (const line of text.split('\n')) {
        if (HEADERS.includes(line.trim())) {
            cur = line.trim();
            order.push(cur);
            sections[cur] = [];
        } else if (cur) {
            sections[cur].push(line);
        }
    }

    // No standard headers — fix grammar on the whole text as-is
    if (order.length === 0) return fixGrammarLines(text, false);

    const out = [];
    for (const header of order) {
        out.push(header);
        const enhanced = await fixGrammarLines(sections[header].join('\n'), header === 'Yesterday:');
        if (enhanced) out.push(enhanced);
        out.push('');
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
}

function getPreviousWorkday(dateStr) {
    const d = new Date(dateStr + 'T00:00:00');
    for (let i = 0; i < 14; i++) {
        d.setDate(d.getDate() - 1);
        const dow = d.getDay();
        if (dow === 0 || dow === 6) continue; // skip weekend
        const dStr = fmtDate(d);
        if (state.allDaysByDate[dStr]?.isHoliday) continue; // skip holiday
        return dStr;
    }
    return null;
}

function formatEntriesForStandup(entries) {
    if (!entries || entries.length === 0) return '';
    return entries.map(e => {
        const ticket = e.ticket?.trim();
        const desc = e.desc?.trim();
        return '- ' + [ticket, desc].filter(Boolean).join(' ');
    }).join('\n');
}

// Returns the text content of the Yesterday section, or '' if absent/empty.
function extractYesterdayContent(text) {
    const m = text.match(/Yesterday:\n([\s\S]*?)(?=\n(?:Today:|Questions\/Comments:)|$)/);
    return m ? m[1].trim() : '';
}

function filterStandupEntries(entries) {
    if (!entries) return [];
    return entries.filter(e => {
        if (!e.recurringId) return true;
        const rule = state.recurringTasks?.find(r => r.id === e.recurringId);
        return !rule?.skipInNotes;
    });
}

function buildStandupTemplate(currentDay) {
    const prevDayStr = getPreviousWorkday(currentDay.date);

    let out = 'Yesterday:\n';
    if (prevDayStr) {
        const prevText = formatEntriesForStandup(filterStandupEntries(state.allDaysByDate[prevDayStr]?.entries));
        if (prevText) out += prevText + '\n';
    }
    out += '\n';

    const todayText = formatEntriesForStandup(filterStandupEntries(currentDay.entries));
    out += 'Today:\n' + (todayText ? todayText + '\n' : '') + '\n';

    out += 'Questions/Comments:\n';
    return out;
}

export function openDayNotesModal(dayIdx) {
    if (!_dayNotesModal) {
        _dayNotesModal = new bootstrap.Modal(document.getElementById('dayNotesModal'));
    }

    _dayNotesIdx = dayIdx;
    const day = state.days[dayIdx];
    const dayName = WEEK_DAYS[dayIdx];

    document.getElementById('day-notes-modal-title').textContent = `Notes — ${dayName}`;
    const textarea = document.getElementById('day-notes-textarea');
    const dirty = document.getElementById('day-notes-dirty');
    const hint = document.getElementById('day-notes-hint');
    const saveBtn = document.getElementById('btn-save-day-notes');
    const enhanceBtn = document.getElementById('btn-enhance-notes');
    const undoEnhanceBtn = document.getElementById('btn-undo-enhance-notes');

    const originalNotes = day.notes || '';
    textarea.value = originalNotes || buildStandupTemplate(day);

    const hasExisting = !!originalNotes;
    textarea.readOnly = hasExisting;
    hint.style.display = hasExisting ? 'block' : 'none';
    dirty.style.display = 'none';
    saveBtn.disabled = true;
    undoEnhanceBtn.style.display = 'none';
    let preEnhanceSnapshot = null;

    const markDirty = () => {
        const isDirty = textarea.value !== originalNotes;
        dirty.style.display = isDirty ? 'inline' : 'none';
        saveBtn.disabled = !isDirty;
    };

    const updateEnhanceBtn = () => {
        enhanceBtn.style.display =
            isFeatureEnabled('suggestions') && textarea.value.trim() ? '' : 'none';
    };

    markDirty();
    updateEnhanceBtn();

    textarea.ondblclick = () => {
        if (textarea.readOnly) {
            textarea.readOnly = false;
            hint.style.display = 'none';
            textarea.focus();
            const len = textarea.value.length;
            textarea.setSelectionRange(len, len);
        }
    };

    textarea.oninput = () => { markDirty(); updateEnhanceBtn(); };

    enhanceBtn.onclick = async () => {
        const current = textarea.value.trim();
        if (!current) return;

        textarea.readOnly = false;
        hint.style.display = 'none';

        const icon = enhanceBtn.querySelector('i');
        enhanceBtn.disabled = true;
        icon.className = 'bi bi-hourglass-split me-1';

        preEnhanceSnapshot = textarea.value;
        const improved = await enhanceStandupNotes(current);
        if (improved) {
            textarea.value = improved;
            markDirty();
            undoEnhanceBtn.style.display = '';
        }

        icon.className = 'bi bi-stars me-1';
        enhanceBtn.disabled = false;
    };

    undoEnhanceBtn.onclick = () => {
        if (preEnhanceSnapshot === null) return;
        textarea.value = preEnhanceSnapshot;
        preEnhanceSnapshot = null;
        undoEnhanceBtn.style.display = 'none';
        markDirty();
        updateEnhanceBtn();
    };

    saveBtn.onclick = () => {
        state.days[_dayNotesIdx].notes = textarea.value;
        saveState();
        const nowHasNotes = !!textarea.value;
        const card = document.getElementById(`day-card-${_dayNotesIdx}`);
        if (card) {
            // Update body button
            const openBtn = card.querySelector('.day-notes-open-btn');
            if (openBtn) {
                openBtn.classList.toggle('has-notes', nowHasNotes);
                openBtn.title = nowHasNotes ? 'View/Edit Notes' : 'Add Notes';
                openBtn.textContent = 'Notes';
            }
            // Update header indicator
            const controls = card.querySelector('.day-controls');
            const existingIndicator = controls?.querySelector('.day-notes-indicator');
            if (nowHasNotes && !existingIndicator && controls) {
                const span = document.createElement('span');
                span.className = 'day-notes-indicator';
                span.title = 'Has notes';
                span.innerHTML = '<i class="bi bi-journal-text"></i>';
                controls.insertBefore(span, controls.firstChild);
            } else if (!nowHasNotes && existingIndicator) {
                existingIndicator.remove();
            }
        }
        undoEnhanceBtn.style.display = 'none';
        preEnhanceSnapshot = null;
        _dayNotesModal.hide();
    };

    document.getElementById('btn-fetch-prev-notes').onclick = () => {
        const currentDay = state.days[_dayNotesIdx];
        const currentVal = textarea.value;

        if (extractYesterdayContent(currentVal)) {
            showToast('Yesterday already filled — not overriding', 'info');
            return;
        }

        // Template not present at all → insert full template
        if (!currentVal.includes('Yesterday:')) {
            const existing = currentVal.trimEnd();
            textarea.value = existing ? existing + '\n\n' + buildStandupTemplate(currentDay) : buildStandupTemplate(currentDay);
        } else {
            // Template present but Yesterday is empty → inject entries after "Yesterday:\n"
            const prevDayStr = getPreviousWorkday(currentDay.date);
            const prevText = prevDayStr ? formatEntriesForStandup(filterStandupEntries(state.allDaysByDate[prevDayStr]?.entries)) : '';
            if (prevText) {
                textarea.value = currentVal.replace(/Yesterday:\n/, 'Yesterday:\n' + prevText + '\n');
            }
        }

        textarea.readOnly = false;
        hint.style.display = 'none';
        markDirty();
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    };

    _dayNotesModal.show();
    if (!hasExisting) {
        document.getElementById('dayNotesModal').addEventListener('shown.bs.modal', () => {
            textarea.focus();
        }, { once: true });
    }
}

export function rerenderDayCard(dayIdx) {
    const existing = document.getElementById(`day-card-${dayIdx}`);
    const oldChipText = existing?.querySelector('.day-hours-total')?.textContent;
    const newCard = buildDayCard(state.days[dayIdx], dayIdx);
    existing.replaceWith(newCard);
    const newChip = newCard.querySelector('.day-hours-total');
    if (newChip && newChip.textContent !== oldChipText) {
        newChip.classList.add('chip-bounce');
        newChip.addEventListener('animationend', () => newChip.classList.remove('chip-bounce'), { once: true });
    }
}

export function toggleDay(dayIdx) {
    if (!state.days[dayIdx].expanded) {
        state.days.forEach((d, i) => {
            if (i !== dayIdx && d.expanded) {
                d.expanded = false;
                rerenderDayCard(i);
            }
        });
        state.days[dayIdx].expanded = true;
        state.lastOpenedDateByWeek[state.weekValue] = state.days[dayIdx].date;
        saveState();
        rerenderDayCard(dayIdx);
    } else {
        const body = document.getElementById(`day-body-${dayIdx}`);
        if (body) {
            body.classList.add('collapsing');
            setTimeout(() => {
                state.days[dayIdx].expanded = false;
                rerenderDayCard(dayIdx);
            }, 200);
        } else {
            state.days[dayIdx].expanded = false;
            rerenderDayCard(dayIdx);
        }
        saveState();
    }
}

function startDrag(e, row, dayIdx) {
    const entriesList = document.getElementById(`entries-${dayIdx}`);
    if (!entriesList) return;

    let draggingRow     = row;
    let ghost           = null;
    let dragSrcGroupIdx = parseInt(row.dataset.groupIdx);
    let dragSrcItemIdx  = parseInt(row.dataset.itemIdx);
    let offsetX = 0, offsetY = 0;
    let rafId = null;
    let lastMouseX = e.clientX, lastMouseY = e.clientY;

    const rect = row.getBoundingClientRect();
    offsetX = e.clientX - rect.left;
    offsetY = e.clientY - rect.top;

    ghost = row.cloneNode(true);
    ghost.classList.remove('dragging');
    ghost.style.cssText = [
        'position:fixed',
        'pointer-events:none',
        'z-index:99999',
        'width:' + rect.width + 'px',
        'left:' + (e.clientX - offsetX) + 'px',
        'top:' + (e.clientY - offsetY) + 'px',
        'opacity:0.92',
        'background:var(--bg-card)',
        'border:1.5px solid var(--border-accent)',
        'border-radius:8px',
        'box-shadow:0 16px 40px rgba(0,0,0,0.7)',
        'transition:none',
        'cursor:grabbing',
        'transform:rotate(3deg) scale(1.03)'
    ].join(';');
    document.body.appendChild(ghost);
    row.classList.add('dragging');

    function getRowAt(clientX, clientY) {
        let found = null;
        let minDist = Infinity;
        entriesList.querySelectorAll('.entry-row').forEach(r => {
            if (r === draggingRow) return;
            const rRect = r.getBoundingClientRect();
            if (clientY >= rRect.top && clientY <= rRect.bottom) { found = r; return; }
            const dist = Math.min(Math.abs(clientY - rRect.top), Math.abs(clientY - rRect.bottom));
            if (dist < 20 && dist < minDist) { minDist = dist; found = r; }
        });
        return found;
    }

    function cleanup() {
        if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
        if (ghost) { ghost.remove(); ghost = null; }
        if (draggingRow) draggingRow.classList.remove('dragging');
        entriesList.querySelectorAll('.entry-row').forEach(r => r.classList.remove('drag-over', 'drag-over-invalid'));
        draggingRow = null;
        dragSrcGroupIdx = null;
        dragSrcItemIdx  = null;
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup',   onMouseUp);
    }

    function onMouseMove(ev) {
        lastMouseX = ev.clientX;
        lastMouseY = ev.clientY;
        if (rafId !== null) return;
        rafId = requestAnimationFrame(() => {
            rafId = null;
            if (!ghost) return;
            ghost.style.left = (lastMouseX - offsetX) + 'px';
            ghost.style.top  = (lastMouseY - offsetY) + 'px';

            entriesList.querySelectorAll('.entry-row').forEach(r => r.classList.remove('drag-over', 'drag-over-invalid'));
            const target = getRowAt(lastMouseX, lastMouseY);
            if (!target) return;

            const toGroupIdx = parseInt(target.dataset.groupIdx);
            const isValid = !(dragSrcItemIdx > 0 && toGroupIdx !== dragSrcGroupIdx);
            if (isValid) {
                if (dragSrcItemIdx === 0) {
                    entriesList.querySelectorAll(`.entry-row[data-group-idx="${toGroupIdx}"]`).forEach(r => r.classList.add('drag-over'));
                } else {
                    target.classList.add('drag-over');
                }
            } else {
                target.classList.add('drag-over-invalid');
            }
        });
    }

    function onMouseUp(ev) {
        if (!draggingRow) { cleanup(); return; }
        const target = getRowAt(ev.clientX, ev.clientY);
        const srcGrpIdx = dragSrcGroupIdx;
        const srcItmIdx = dragSrcItemIdx;
        let toGrpIdx = null, toItmIdx = null;
        if (target) {
            toGrpIdx = parseInt(target.getAttribute('data-group-idx'));
            toItmIdx = parseInt(target.getAttribute('data-item-idx'));
        }
        cleanup();
        if (!target || srcGrpIdx === null) return;
        if (srcGrpIdx === toGrpIdx && srcItmIdx === toItmIdx) return;
        if (srcItmIdx > 0 && toGrpIdx !== srcGrpIdx) return;

        const groups = buildGroups(state.days[dayIdx].entries);
        if (srcGrpIdx === toGrpIdx) {
            const grp = groups[srcGrpIdx];
            const [movedItem] = grp.items.splice(srcItmIdx, 1);
            const [movedIdx]  = grp.indices.splice(srcItmIdx, 1);
            grp.items.splice(toItmIdx, 0, movedItem);
            grp.indices.splice(toItmIdx, 0, movedIdx);
        } else {
            if (srcItmIdx > 0) return;
            const [movedGroup] = groups.splice(srcGrpIdx, 1);
            groups.splice(toGrpIdx, 0, movedGroup);
        }
        const newEntries = [];
        groups.forEach(grp => grp.items.forEach(item => newEntries.push(item)));
        state.days[dayIdx].entries = newEntries;
        saveState();
        rerenderDayCard(dayIdx);
    }

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup',   onMouseUp);
}

export function initDaysContainer() {
    const container = document.getElementById('days-container');

    container.addEventListener('click', e => {
        const quickViewBtn = e.target.closest('.day-quick-view-btn');
        if (quickViewBtn) {
            openDayQuickView(parseInt(quickViewBtn.closest('.day-card-header').dataset.day));
            return;
        }
        const starBtn = e.target.closest('.entry-btn-star');
        if (starBtn) {
            const row = starBtn.closest('.entry-row');
            toggleEntryStarred(parseInt(row.dataset.day), parseInt(row.dataset.entry), starBtn);
            return;
        }
        const loggedBtn = e.target.closest('.entry-btn-logged');
        if (loggedBtn) {
            const row = loggedBtn.closest('.entry-row');
            toggleEntryLogged(parseInt(row.dataset.day), parseInt(row.dataset.entry), loggedBtn);
            return;
        }
        const notesBtn = e.target.closest('.day-notes-open-btn');
        if (notesBtn) {
            openDayNotesModal(parseInt(notesBtn.dataset.day));
            return;
        }
        const addBtn = e.target.closest('.add-entry-btn');
        if (addBtn) {
            openEntryModal(parseInt(addBtn.dataset.day), -1);
            return;
        }
        const header = e.target.closest('.day-card-header');
        if (header) {
            toggleDay(parseInt(header.dataset.day));
        }
    });

    container.addEventListener('dblclick', e => {
        const row = e.target.closest('.entry-row');
        if (!row) return;
        if (e.target.closest('.drag-handle') || e.target.closest('.entry-btn-eye') ||
            e.target.closest('.entry-btn-star') || e.target.closest('.entry-btn-logged')) return;
        openEntryModal(parseInt(row.dataset.day), parseInt(row.dataset.entry));
    });

    container.addEventListener('contextmenu', e => {
        const row = e.target.closest('.entry-row');
        if (!row) return;
        e.preventDefault();
        showEntryContextMenu(row, e.clientX, e.clientY);
    });

    container.addEventListener('change', e => {
        const cb = e.target.closest('input[type="checkbox"][data-day]');
        if (cb) {
            const dayIdx = parseInt(cb.dataset.day);
            const lbl = document.getElementById(`holiday-label-${dayIdx}`);
            state.days[dayIdx].isHoliday = cb.checked;
            lbl.style.display = cb.checked ? 'block' : 'none';
            if (!cb.checked) {
                state.days[dayIdx].leaveTypeId = '';
            } else {
                state.days[dayIdx].leaveTypeId = resolveLeaveTypeId(state.days[dayIdx]);
            }
            rerenderDayCard(dayIdx);
            updateSummary();
            saveState();
            return;
        }
        const sel = e.target.closest('select[data-role="holiday-label"]');
        if (sel) {
            const dayIdx = parseInt(sel.dataset.day);
            state.days[dayIdx].leaveTypeId = sel.value;
            const leaveType = state.leaveTypes?.find(t => t.id === sel.value);
            if (leaveType) state.days[dayIdx].holidayLabel = leaveType.label;
            rerenderDayCard(dayIdx);
            updateSummary();
            saveState();
        }
    });

    container.addEventListener('mousedown', e => {
        if (e.button !== 0) return;
        const handle = e.target.closest('.drag-handle');
        if (!handle) return;
        const row = handle.closest('.entry-row');
        if (!row) return;
        e.preventDefault();
        startDrag(e, row, parseInt(row.dataset.day));
    });
}
