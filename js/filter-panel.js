/**
 * builds the two-step filter menu
 * list and map picks share the same callbacks
 * callbacks: onTypeSelected(type), onSelection(type, id), onClear(), onResetMap()
 * onResetMap runs after the Reset map button clears the panel, to send the map home
 * onTypeSelected gets null while options load, then the selected type
 * select(type, id) is the programmatic path used by map feature clicks; it resolves true once
 * picked, false when the type or option is unavailable, and null when newer navigation
 * (Back, Reset map, another pick) took over while it loaded, so the caller drops it
 * selectType(type) opens a type without picking an option, used by anchor links
 * option data stays cached after a successful load for the life of this panel
 * searchOptions(type) lists the same options more cheaply for the category search,
 * e.g. names without geometry; it defaults to loadOptions
 * a type with parent { type, option } opens from that option of its parent type
 * instead of listing on its own, and its back button returns to the parent
 * going back always drops the picked option, so the list of every report never opens
 * with an area or camera still selected
 * onOptionHover(type, id) names the option row under the mouse or keyboard focus, in the
 * open type's list or among the search results of every report, and gets a null id once
 * no row is hovered, so the map can preview it; that null id
 * comes with { chosen: true } when the hovered row was just picked
 */
import { bindBottomSheet, isPhoneLayout } from './bottom-sheet.js';
import { createDisclosure, idFromLabel } from './disclosure.js';
import { attachInfoTooltip } from './info-tooltip.js';

// the first view's search covers every type, so it names reports rather than one kind of area
const ALL_REPORTS_SEARCH = 'Search all reports...';

export function initFilterPanel({
  types = [],
  loadOptions,
  searchOptions = loadOptions,
  onTypeSelected = () => {},
  onSelection = () => {},
  onClear = () => {},
  onResetMap = () => {},
  onOptionHover = () => {},
} = {}) {
  const root = document.getElementById('filter-panel');
  if (!root) throw new Error('Filter panel container #filter-panel is missing');
  if (typeof loadOptions !== 'function') throw new TypeError('loadOptions must be a function');

  // rebuild the panel contents while keeping its outer shell in the page
  root.replaceChildren();
  const shellApi = bindControlShell();
  // the PDF icon on "All" options explains the report on hover
  const tooltip = attachInfoTooltip(root);

  // selection state belongs to this panel instance, while request ids fence off stale async work
  let activeType = null;
  let activeId = null;
  let options = [];
  let requestId = 0;
  let globalSearchId = 0;
  const optionsCache = new Map();
  const searchCache = new Map();

  // folders (groups of types) the user has open, as joined name paths
  const openFolders = new Set();
  // cleared once the category list is actually visible and scrolled back to its first row
  let resetCategoryScroll = false;

  const header = document.createElement('div');
  header.className = 'filter-panel__header';

  const backButton = document.createElement('button');
  backButton.type = 'button';
  backButton.className = 'filter-panel__back';

  // icon is decorative; the text label names the list it goes back to
  const backIcon = document.createElement('i');
  backIcon.className = 'fa-solid fa-arrow-left';
  backIcon.setAttribute('aria-hidden', 'true');
  const backLabel = document.createElement('span');
  backButton.append(backIcon, backLabel);

  const title = document.createElement('h2');
  title.className = 'control-menu__title filter-panel__title';
  title.textContent = 'Coverage report by...';

  // the back button sits above the heading so the heading does not read as its label
  header.append(backButton, title);

  const status = document.createElement('p');
  status.className = 'filter-panel__status';

  // loading and empty-state updates are announced without moving focus
  status.setAttribute('aria-live', 'polite');

  // the first view searches type names and option names across all categories
  const categoryView = document.createElement('div');
  categoryView.className = 'filter-panel__view';
  const categorySearch = makeSearch(ALL_REPORTS_SEARCH, 'filter-category-search');
  const categoryList = makeList('filter-category-list', 'Coverage types');
  categoryView.append(categorySearch.wrapper, categoryList);

  // the second view narrows choices to the currently selected type
  const optionView = document.createElement('div');
  optionView.className = 'filter-panel__view';
  optionView.hidden = true;
  const optionSearch = makeSearch(ALL_REPORTS_SEARCH, 'filter-option-search');
  const optionList = makeList('filter-option-list', 'Coverage options');
  optionView.append(optionSearch.wrapper, optionList);
  const viewFade = createPanelFade([categoryView, optionView]);

  // the row the map is previewing, as its type and option value, so repeat events do not
  // restart its glow; search results span every type, so the type travels with the value
  let hovered = null;
  const previewOption = (type, value, details = {}) => {
    const next = type && value != null ? { type, value } : null;
    if (next?.type === hovered?.type && next?.value === hovered?.value) return;
    const previous = hovered;
    hovered = next;
    // moving onto another type's row, or off every row, ends the old type's preview
    if (previous && previous.type !== next?.type) onOptionHover(previous.type, null, details);
    if (next) onOptionHover(next.type, next.value, details);
  };
  // rows in the open type's list belong to that type
  const reportHover = (value, details = {}) => previewOption(activeType?.value, value, details);
  const rowValue = (target) => target?.closest?.('.filter-panel__item[data-value]')?.dataset.value ?? null;
  // the picked row never previews: focus lands on it after a pick, and its rebuilt row comes
  // up under a still pointer, while the map already shows it as picked
  const previewRow = (target) => {
    const value = rowValue(target);
    reportHover(activeId != null && value === `${activeId}` ? null : value);
  };

  // a touch has no hover, so only a mouse previews; group headers and gaps clear it
  optionList.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'mouse') previewRow(event.target);
  });
  optionList.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') reportHover(null);
  });
  // keyboard focus previews the same way as a mouse
  optionList.addEventListener('focusin', (event) => previewRow(event.target));
  optionList.addEventListener('focusout', (event) => {
    if (!optionList.contains(event.relatedTarget)) reportHover(null);
  });

  // a search result names an option in any type, so its row carries both; type hits and
  // the folder tree carry neither and clear the preview
  const previewSearchRow = (target) => {
    const row = target?.closest?.('.filter-panel__item[data-preview-type]');
    previewOption(row?.dataset.previewType, row?.dataset.previewValue ?? null);
  };
  categoryList.addEventListener('pointerover', (event) => {
    if (event.pointerType === 'mouse') previewSearchRow(event.target);
  });
  categoryList.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'mouse') previewOption(null, null);
  });
  categoryList.addEventListener('focusin', (event) => previewSearchRow(event.target));
  categoryList.addEventListener('focusout', (event) => {
    if (!categoryList.contains(event.relatedTarget)) previewOption(null, null);
  });

  // use the page-level clear control when the layout already provides one
  const clearButton = document.getElementById('filter-clear') ?? makeClearButton();
  if (!clearButton.id) root.append(header, status, categoryView, optionView, clearButton);
  else root.append(header, status, categoryView, optionView);

  const setStatus = (text, error = false) => {
    status.textContent = text;

    // error styling stays on the live region so status text remains readable
    status.classList.toggle('is-error', error);
  };

  const setOptionSearchLabel = (text) => {
    optionSearch.input.placeholder = text;
    optionSearch.input.setAttribute('aria-label', text);
  };

  // names the open type and, once its options load, how many there are, e.g. "Search 12 ODF districts..."
  // the combined "All" option is not counted
  const optionSearchText = () => {
    if (!activeType) return ALL_REPORTS_SEARCH;
    const plural = activeType.plural ?? activeType.label;
    const count = options.filter((option) => !option.combined).length;
    return count > 1 ? `Search ${count} ${plural}...` : `Search ${plural}...`;
  };

  // the type a nested option opens, e.g. National Forest from Federal land
  const nestedType = (option) => activeType && types.find(({ parent }) =>
    parent?.type === activeType.value && `${parent.option}` === `${option.value}`);
  // the type the active nested type opened from, or null at the top level
  const parentType = () => (activeType?.parent
    ? types.find(({ value }) => value === activeType.parent.type) ?? null
    : null);

  const flushCategoryScroll = () => {
    if (!resetCategoryScroll || categoryView.hidden || root.closest('[hidden]')) return;
    categoryList.scrollTop = 0;
    // a collapsed phone sheet can defer layout until reopened, so keep the reset armed until then
    if (!document.getElementById('control-sidebar')?.classList.contains('is-collapsed')) {
      resetCategoryScroll = false;
    }
  };

  const showCategoryView = ({ animate = true } = {}) => {
    reportHover(null);
    title.textContent = 'Coverage report by...';
    backButton.classList.remove('is-visible');
    tooltip.hide();

    // render again so the current search term and active type are reflected
    viewFade.show(categoryView, { animate });
    renderCategories();
    flushCategoryScroll();
  };

  const showOptionView = ({ animate = true } = {}) => {
    title.textContent = activeType ? `Coverage report by ${activeType.label}` : 'Coverage report by...';
    const parent = parentType();
    backLabel.textContent = parent
      ? `Back to ${lowerFirst(parent.label)} reports`
      : 'Back to all coverage reports';
    backButton.classList.add('is-visible');
    viewFade.show(optionView, { animate });

    // give the search field a useful accessible name for the current category
    setOptionSearchLabel(optionSearchText());
    syncOptionSearch();
  };

  // a type whose options only open further menus, like Federal land, hides its search up front
  // so it never flashes while loading; if direct options ever load, the search returns
  const listsOnlyMenus = () => Boolean(activeType) && (
    options.length
      ? options.every((option) => nestedType(option))
      : types.some(({ parent }) => parent?.type === activeType.value)
  );
  const syncOptionSearch = () => {
    const hide = listsOnlyMenus();
    optionSearch.wrapper.hidden = hide;
    if (hide) optionSearch.input.value = '';
  };

  // lands keyboard focus in the category view: its search on desktop, or a row on phones so the
  // on-screen keyboard does not pop up
  const focusCategoryView = () => {
    if (isPhoneLayout()) listTabStop(categoryList)?.focus();
    else categorySearch.input.focus();
  };

  // lands keyboard focus in the open type: its search on desktop, or a row when the search is
  // hidden or on phones where focusing an input would raise the on-screen keyboard
  const focusOptionView = () => {
    if (optionSearch.wrapper.hidden || isPhoneLayout()) listTabStop(optionList)?.focus();
    else optionSearch.input.focus();
  };

  const ensureOptionsLoaded = async (typeValue) => {
    if (optionsCache.has(typeValue)) return optionsCache.get(typeValue);

    // normalize malformed provider responses once and reuse successful results on later views
    const loaded = await loadOptions(typeValue);
    const normalized = Array.isArray(loaded) ? loaded : [];
    optionsCache.set(typeValue, normalized);
    return normalized;
  };

  // a type already opened reuses its full options instead of fetching the search list
  const ensureSearchOptionsLoaded = async (typeValue) => {
    if (optionsCache.has(typeValue)) return optionsCache.get(typeValue);
    if (searchCache.has(typeValue)) return searchCache.get(typeValue);

    const loaded = await searchOptions(typeValue);
    const normalized = Array.isArray(loaded) ? loaded : [];
    searchCache.set(typeValue, normalized);
    return normalized;
  };

  const renderCategories = () => {
    // the rows are about to be replaced, so the one being previewed goes with them
    previewOption(null, null);
    const query = categorySearch.input.value.trim().toLowerCase();
    if (!query) {
      // a search still in flight must not fill the list once the box is empty
      globalSearchId += 1;
      categoryList.removeAttribute('aria-busy');
      // an empty category query keeps the fast, type-only drilldown
      // nested types open from their parent's option list rather than this one
      const listed = types.filter((type) => !type.parent);
      const selected = activeType?.parent?.type ?? activeType?.value;
      renderTypeTree(categoryList, listed, selected, openFolders, (type) => chooseType(type));
      keepTabStop(categoryList);
      setStatus('');
      return;
    }

    // a category query is global and may match labels from unloaded option sets
    renderGlobalSearch(query);
  };

  const renderGlobalSearch = async (query) => {
    // each keystroke supersedes pending searches, including their eventual DOM writes
    const searchId = ++globalSearchId;
    const matchingTypes = types.filter((type) => `${type.label}`.toLowerCase().includes(query));
    categoryList.replaceChildren();

    // keep assistive technology aware that results are being assembled
    categoryList.setAttribute('aria-busy', 'true');
    setStatus('Searching…');

    // search options in every type so users dont need to know the right category first
    const optionMatches = [];
    await Promise.all(types.map(async (type) => {
      try {
        const loaded = await ensureSearchOptionsLoaded(type.value);
        if (searchId !== globalSearchId) return;
        // "Deschutes County" finds Deschutes in County as well as "Deschutes" does
        const typeLabel = `${type.label}`.toLowerCase();
        loaded
          .filter((option) => optionMatchesQuery(option, query) ||
            `${parseStateLabel(option).displayLabel} ${typeLabel}`.toLowerCase().includes(query))
          .forEach((option) => optionMatches.push({ type, option }));
      } catch (error) {
        // keep other categories searchable when one provider request fails
        console.error(`Unable to load options for ${type.value}:`, error);
      }
    }));

    // a slower earlier query must not overwrite the results for the latest input
    if (searchId !== globalSearchId) return;
    categoryList.removeAttribute('aria-busy');

    // an option that only opens a nested type, like Federal land's National Forest, is listed
    // once as that type rather than twice
    const typeHits = new Map(matchingTypes.map((type) => [type.value, type]));
    const directMatches = optionMatches.filter(({ type, option }) => {
      const opens = types.find(({ parent }) =>
        parent?.type === type.value && `${parent.option}` === `${option.value}`);
      if (opens) typeHits.set(opens.value, opens);
      return !opens;
    });

    // merge type and option hits, then sort together for one predictable result list
    const items = [
      ...[...typeHits.values()].map((type) => ({
        value: `type:${type.value}`,
        label: type.label,
        meta: null,
        kind: 'type',
        type,
      })),
      ...directMatches.map(({ type, option }) => ({
        value: `option:${type.value}:${option.value}`,
        label: searchResultOptionLabel(option, type.value),
        meta: type.label,
        kind: 'option',
        type,
        option,
      })),
    ].sort((a, b) => a.label.localeCompare(b.label));

    renderSearchResults(categoryList, items, activeId, async (item) => {
      if (item.kind === 'type') {
        // type hits open the normal second step without selecting an option
        await chooseType(item.type);
        return;
      }

      // option hits skip the intermediate view and apply the exact matching option
      // the preview ends as a pick, so a camera's glow fades instead of blinking out
      previewOption(null, null, { chosen: true });
      // search hits come from the names-only list, so pick the loaded option with the same value
      const opening = chooseType(item.type, { focusSearch: false });
      const pick = pickId;
      await opening;
      // another pick, Back or Reset map while the options loaded takes over from this one
      const option = options.find((entry) => `${entry.value}` === `${item.option.value}`);
      if (pick !== pickId || activeType?.value !== item.type.value || !option) return;
      await chooseOption(option);
      categorySearch.input.value = '';
      // the result row is gone with the search view, so focus moves to the picked row
      if (!isPhoneLayout()) optionList.querySelector('.filter-panel__item[aria-selected="true"]')?.focus();
    });
    keepTabStop(categoryList);

    if (!items.length) setStatus('No matches found.', true);
    else setStatus('');
  };

  const renderOptions = () => {
    // the rows under an open tooltip are about to be replaced, and a pick takes over from the preview
    tooltip.hide();
    reportHover(null);
    // a row that had keyboard focus gets it back once the rows are rebuilt
    const focusedValue = optionList.contains(document.activeElement) ? rowValue(document.activeElement) : null;
    syncOptionSearch();
    drawOptions();
    keepTabStop(optionList);
    if (focusedValue != null) {
      optionList.querySelector(`.filter-panel__item[data-value="${CSS.escape(focusedValue)}"]`)?.focus();
    }
  };

  const drawOptions = () => {
    const query = optionSearch.input.value.trim().toLowerCase();
    const visible = options.filter((option) => optionMatchesQuery(option, query))
      .map((option) => (nestedType(option) ? { ...option, opens: true } : option));
    // district-like datasets carry state prefixes and need separate collapsible buckets
    // options that name their own group, like cameras by provider, use the same buckets
    const grouped = visible.some((option) => option.group);
    if (activeType && (STATE_SPLIT_TYPES.has(activeType.value) || grouped)) {
      renderGroupedItems(optionList, visible, activeId, (option) => chooseOption(option), {
        query,
      });
    } else {
      renderItems(optionList, visible, activeId, (option) => chooseOption(option), {
        indentMembers: Boolean(activeType && INDENTED_MEMBER_TYPES.has(activeType.value)),
      });
    }

    if (!visible.length && options.length) setStatus('No options match that search.', true);
    else setStatus('');
  };

  // the latest type change, so a map pick made while its options load can wait for them
  let typeChange = Promise.resolve();
  // counts picks, type changes and resets, so a pick that waited on options can tell it was overtaken
  let pickId = 0;
  const chooseType = (type, choice) => {
    pickId += 1;
    typeChange = openType(type, choice);
    return typeChange;
  };

  const openType = async (type, { focusSearch = true } = {}) => {
    if (activeType?.value === type.value && options.length) {
      // reopening the loaded category should preserve its current option selection
      showOptionView();
      renderOptions();
      if (focusSearch) focusOptionView();
      return;
    }

    // invalidate older category loads before changing the visible selection
    const request = ++requestId;
    // the old type's preview clears before the type changes
    reportHover(null);
    activeType = type;
    activeId = null;
    options = [];

    // open the folders holding this type so the back button lands on it
    (type.group ?? []).forEach((_, depth) => openFolders.add(folderKey(type.group.slice(0, depth + 1))));
    groupExpandedState.clear();
    optionSearch.input.value = '';
    showOptionView();
    optionList.replaceChildren();
    optionList.setAttribute('aria-busy', 'true');
    setStatus('Loading options…');

    // clear the previous map highlight while this category has no usable options
    await onTypeSelected(null);
    try {
      const loaded = await ensureOptionsLoaded(type.value);

      // selection may have changed while the provider request was in flight
      if (request !== requestId) return;
      options = loaded;
      setOptionSearchLabel(optionSearchText());
      renderOptions();
      await onTypeSelected(type.value);

      // focus only after the new options exist in the DOM
      if (focusSearch) focusOptionView();
    } catch (error) {
      // only the current request owns the visible error state
      if (request !== requestId) return;
      setStatus('Unable to load options. Try again.', true);
      optionList.replaceChildren();
      console.error('Unable to load filter options:', error);
    } finally {
      // stale requests must not clear the busy state of a newer request
      if (request === requestId) optionList.removeAttribute('aria-busy');
    }
  };

  const chooseOption = async (option) => {
    if (!activeType || !option) return;
    const child = nestedType(option);
    if (child) {
      await chooseType(child);
      return;
    }

    // the preview ends as a pick, before the rows are replaced
    reportHover(null, { chosen: true });
    // update selection styling before the map callback finishes
    activeId = option.value;
    renderOptions();
    // a pick made from the map or a link may sit far down the list, so bring it into view
    scrollRowIntoView(optionList, optionList.querySelector('.filter-panel__item[aria-selected="true"]'));
    await onSelection(activeType.value, option.value);
  };

  // Back keeps the folders open so the type it left is still in sight; Reset map closes them
  const reset = async ({ animate = false, keepFolders = false } = {}) => {
    // invalidate pending category loads and searches before clearing their UI
    requestId += 1;
    globalSearchId += 1;
    pickId += 1;
    activeType = null;
    activeId = null;
    options = [];
    if (!keepFolders) {
      openFolders.clear();
      // a fresh start shows the list from its first report once the view is visible
      resetCategoryScroll = true;
    }
    groupExpandedState.clear();
    categorySearch.input.value = '';
    optionSearch.input.value = '';

    // reset the category-specific search name with the visible category view
    setOptionSearchLabel(ALL_REPORTS_SEARCH);
    optionList.removeAttribute('aria-busy');
    categoryList.removeAttribute('aria-busy');
    setStatus('');
    showCategoryView({ animate });

    // let the caller remove map layers and restore its own dependent controls
    await onClear();
  };

  // searches rerender from current state, while selection callbacks own map updates
  categorySearch.input.addEventListener('input', renderCategories);
  optionSearch.input.addEventListener('input', renderOptions);
  backButton.addEventListener('click', async () => {
    const parent = parentType();
    if (parent) {
      // a nested type steps back to the list it opened from, which drops the nested pick
      chooseType(parent);
      return;
    }

    // the list of every report holds no selection, so leaving a type clears the map too
    const leaving = reset({ animate: true, keepFolders: true });

    // return focus to the category view; on phones focus a row rather than raising the keyboard
    focusCategoryView();
    await leaving;
  });

  clearButton.addEventListener('click', async () => {
    // a phone's sheet would hide half the home view, so it closes first and the map frames
    // the region around the tab bar alone
    if (isPhoneLayout()) shellApi?.collapse();
    await reset();
    onResetMap();
  });
  shellApi?.onShow?.('filter', () => {
    flushCategoryScroll();
    const list = optionView.hidden ? categoryList : optionList;
    if (!listTabStop(list)) keepTabStop(list);
  });
  renderCategories();

  const select = async (typeValue, id) => {
    // map-driven selections open the right tab without forcing the sidebar open
    shellApi?.openTab('filter', { expand: false });
    const type = types.find((entry) => entry.value === typeValue);
    if (!type) return false;
    const request = requestId;
    let expected = request;
    let pick;
    if (!activeType || activeType.value !== typeValue) {
      const opening = chooseType(type, { focusSearch: false });
      // the type change this pick starts counts as the pick itself
      pick = pickId;
      expected = request + 1;
      await opening;
    } else {
      pick = ++pickId;
      showOptionView({ animate: false });
      // a second pick of the same type, e.g. another camera, waits for the options the first is loading
      await typeChange;
    }

    // Back, Reset map or another pick while the options loaded takes over from this one
    if (pick !== pickId || activeType?.value !== typeValue || requestId !== expected) return null;

    // provider ids may arrive as numbers from map features and strings from option data
    const option = options.find((entry) => `${entry.value}` === `${id}`);
    if (!option) return false;
    // a search the pick doesn't match would hide its row, so the list shows in full again
    optionSearch.input.value = '';
    await chooseOption(option);
    return pick === pickId ? true : null;
  };

  const clearSelection = async () => {
    // without a chosen type there is nothing to stay in, so clear everything
    if (!activeType) return reset();

    // drop only the picked option and keep the user in the current type; a pick still waiting
    // on options must not bring one back
    pickId += 1;
    activeId = null;
    showOptionView({ animate: false });
    renderOptions();

    // the type callback restores the map and results to an unselected type
    await onTypeSelected(activeType.value);
  };

  const selectType = async (typeValue) => {
    shellApi?.openTab('filter', { expand: false });
    const type = types.find((entry) => entry.value === typeValue);
    if (!type) return false;

    // reopening the active type would keep its picked option, so drop that instead
    if (activeType?.value === typeValue && options.length) {
      await clearSelection();
      return true;
    }

    await chooseType(type, { focusSearch: false });
    return activeType?.value === typeValue;
  };

  return {
    select,
    selectType,
    reset,
    clearSelection,
    // keyboard focus back into the open list, e.g. after the results panel closes
    // when another tab or a collapsed sidebar hides the list, the open tab takes focus instead
    focus() {
      const shell = document.getElementById('control-sidebar');
      if (root.closest('[hidden]') || shell?.classList.contains('is-collapsed')) {
        shell?.querySelector('.control-rail__button.is-active')?.focus();
      } else if (!optionView.hidden) focusOptionView();
      else focusCategoryView();
    },
  };
}

function bindControlShell() {
  const shell = document.getElementById('control-sidebar');
  if (!shell) return null;

  // the panel and map layers can both ask for this API during startup
  if (shell.dataset.bound === 'true') {
    return shell._controlShellApi ?? null;
  }

  shell.dataset.bound = 'true';

  const tabs = [...shell.querySelectorAll('[data-control-tab]')];
  const menus = new Map(
    [...shell.querySelectorAll('.control-menu')].map((menu) => [menu.id.replace('-menu', ''), menu])
  );

  const menuFade = createPanelFade([...menus.values()]);
  const rail = shell.querySelector('.control-rail');
  const body = shell.querySelector('.control-shell__body');
  const collapse = shell.querySelector('.control-shell__collapse');

  const showListeners = [];
  const notifyShown = () => {
    if (shell.classList.contains('is-collapsed')) return;
    const active = tabs.find((tab) => tab.classList.contains('is-active'))?.dataset.controlTab;
    if (!active) return;
    for (const { name, listener } of showListeners) {
      if (name === active) listener();
    }
  };

  // hide collapsed content from keyboard and assistive technology without disabling the rail
  const setCollapsed = (collapsed) => {
    const wasCollapsed = shell.classList.contains('is-collapsed');
    shell.classList.toggle('is-collapsed', collapsed);
    body?.toggleAttribute('inert', collapsed);
    rail?.removeAttribute('inert');
    collapse?.setAttribute('aria-expanded', `${!collapsed}`);
    collapse?.setAttribute('aria-label', collapsed ? 'Expand map controls' : 'Collapse map controls');

    // move focus to the remaining visible control before collapsing the focused menu;
    // on phones the grab handle hides with the sheet, so focus moves to the active tab instead
    if (collapsed && (rail?.contains(document.activeElement) || body?.contains(document.activeElement))) {
      if (isPhoneLayout()) rail?.querySelector('.control-rail__button.is-active')?.focus();
      else collapse?.focus();
    }
    if (!collapsed && wasCollapsed) notifyShown();
  };

  // tabs use roving focus so arrow keys move through one stop at a time
  const activateTab = (tab, { focus = false, expand = true } = {}) => {
    const selected = tab.dataset.controlTab;
    for (const candidate of tabs) {
      const active = candidate === tab;
      candidate.classList.toggle('is-active', active);
      candidate.setAttribute('aria-selected', `${active}`);
      candidate.tabIndex = active ? 0 : -1;
    }

    // switch menus instantly and keep the class state in sync for layout styles
    menuFade.show(menus.get(selected), { animate: false });
    for (const [name, menu] of menus) {
      menu.classList.toggle('is-open', name === selected);
    }

    if (expand) setCollapsed(false);
    notifyShown();

    // clicks keep normal browser focus behavior; keyboard moves request focus explicitly
    if (focus) tab.focus();
  };

  for (const tab of tabs) {
    tab.addEventListener('click', () => {
      // on phones the open tab hides the sheet, like the collapse tab does on desktop
      if (isPhoneLayout() && tab.classList.contains('is-active') && !shell.classList.contains('is-collapsed')) {
        setCollapsed(true);
        return;
      }
      activateTab(tab, { expand: true });
    });

    tab.addEventListener('keydown', (event) => {
      const current = tabs.indexOf(tab);
      let next = -1;
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
        next = (current + 1) % tabs.length;
      } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
        next = (current - 1 + tabs.length) % tabs.length;
      } else if (event.key === 'Home') {
        next = 0;
      } else if (event.key === 'End') {
        next = tabs.length - 1;
      }

      // unrelated keys retain the browser's default tab behavior
      if (next < 0) return;
      event.preventDefault();
      activateTab(tabs[next], { focus: true });
    });
  }

  collapse?.addEventListener('click', () => {
    setCollapsed(!shell.classList.contains('is-collapsed'));
  });

  const api = {
    openTab(name, options = {}) {
      const tab = tabs.find((item) => item.dataset.controlTab === name);
      if (tab) activateTab(tab, options);
    },
    collapse() {
      setCollapsed(true);
    },
    onShow(name, listener) {
      showListeners.push({ name, listener });
    },
  };

  bindBottomSheet(shell, { setCollapsed });
  shell._controlShellApi = api;
  return api;
}

// reads the fade length from CSS so the cleanup timer cannot drift from the animation
function menuFadeDuration() {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--menu-fade-duration');
  const ms = Number.parseFloat(value);
  if (!Number.isFinite(ms)) return 110;
  return value.trim().endsWith('ms') ? ms : ms * 1000;
}

function createPanelFade(panels) {
  // track outgoing panels separately so rapid view changes can finish cleanly
  let active = panels.find((panel) => !panel.hidden) ?? null;
  let leaving = null;
  let timer = null;

  const hide = (panel) => {
    panel.hidden = true;

    // hidden views must stop receiving focus and disappear from the accessibility tree
    panel.inert = true;
    panel.setAttribute('aria-hidden', 'true');
    panel.classList.remove('is-entering', 'is-leaving');
  };

  return {
    show(next, { animate = true } = {}) {
      if (!next) return;

      // a new transition takes ownership of any pending cleanup timer
      if (timer) clearTimeout(timer);
      timer = null;
      if (leaving) hide(leaving);
      leaving = null;
      for (const panel of panels) panel.classList.remove('is-entering');
      if (active === next) return;

      // keep the outgoing panel mounted for its fade but remove it from interaction immediately
      const previous = active;
      active = next;
      next.hidden = false;
      next.inert = false;
      next.removeAttribute('aria-hidden');
      next.classList.remove('is-leaving');

      const fade = animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (previous && previous !== next) {
        previous.inert = true;
        previous.setAttribute('aria-hidden', 'true');
        if (fade && !previous.hidden) {
          previous.classList.add('is-leaving');
          leaving = previous;
        } else {
          hide(previous);
        }
      }

      if (fade) {
        next.classList.add('is-entering');

        // finish both entering and leaving classes after the matching CSS duration
        timer = setTimeout(() => {
          next.classList.remove('is-entering');
          if (leaving) hide(leaving);
          leaving = null;
          timer = null;
        }, menuFadeDuration());
      }
    },
  };
}

// the rows the keyboard can reach: every row and folder heading not inside a closed folder;
// hidden ancestors outside the list (e.g. an inactive tab) must not strip its tab stop
function visibleRows(list) {
  return [...list.querySelectorAll('.filter-panel__item, .disclosure__toggle')]
    .filter((item) => {
      const hidden = item.closest('[hidden]');
      return !hidden || hidden === list || !list.contains(hidden);
    });
}

// the row Tab lands on in a list
function listTabStop(list) {
  return visibleRows(list).find((item) => item.tabIndex === 0) ?? null;
}

// keeps exactly one reachable row in the tab order, so Tab enters the list once and leaves it next;
// the focused row keeps it, then the picked one, then the first, so a search that hides the picked
// row or a folder that closes over the tab stop can't drop the list from Tab
function keepTabStop(list) {
  const rows = visibleRows(list);
  const stop = rows.find((item) => item === document.activeElement)
    ?? rows.find((item) => item.getAttribute('aria-selected') === 'true')
    ?? rows[0];
  for (const item of list.querySelectorAll('.filter-panel__item, .disclosure__toggle')) {
    item.tabIndex = item === stop ? 0 : -1;
  }
}

// scrolls only the list, not the page or map around it
function scrollRowIntoView(list, row) {
  if (!row) return;
  const listBox = list.getBoundingClientRect();
  const rowBox = row.getBoundingClientRect();
  if (rowBox.top < listBox.top) list.scrollTop -= listBox.top - rowBox.top;
  else if (rowBox.bottom > listBox.bottom) list.scrollTop += rowBox.bottom - listBox.bottom;
}

// "Federal land" reads "federal land" mid-sentence, while "ODF ..." keeps its capitals
function lowerFirst(text) {
  const value = `${text}`;
  return /^[A-Z][a-z]/.test(value) ? value.charAt(0).toLowerCase() + value.slice(1) : value;
}

function makeClearButton() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'filter-panel__clear';
  button.textContent = 'Reset map';
  return button;
}

function makeSearch(label, id) {
  // wrapping the input in its label keeps the visible and accessible names together
  const wrapper = document.createElement('label');
  wrapper.className = 'filter-panel__search';
  wrapper.setAttribute('for', id);
  const input = document.createElement('input');
  input.id = id;
  input.type = 'search';
  input.placeholder = label;
  input.setAttribute('aria-label', label);
  input.autocomplete = 'off';

  // show the mobile keyboard's search action for this field
  input.enterKeyHint = 'search';
  wrapper.append(input);
  return { wrapper, input };
}

function makeList(id, label) {
  const list = document.createElement('div');
  list.id = id;
  list.className = 'filter-panel__list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', label);

  // one delegated key handler covers options recreated on each search
  list.addEventListener('keydown', (event) => moveListFocus(list, event));
  // closing a folder can hide the row that held the tab stop
  list.addEventListener('click', (event) => {
    if (event.target.closest('.disclosure__toggle')) keepTabStop(list);
  });
  return list;
}

const STATE_SPLIT_TYPES = new Set(['county', 'house', 'senate', 'us-house']);

// types whose single areas sit indented under their combined "All" option
const INDENTED_MEMBER_TYPES = new Set(['odf-protection-district', 'rfpa', 'national-forest',
  'wildland-fire-unit', 'wa-dnr-region', 'tribal-land',
  'state']);

// these source labels carry state prefixes so similarly named districts stay distinct
const STATE_LABEL_PREFIX = /^(OR|WA)\s•\s*(.+)$/;

function searchResultOptionLabel(option, typeValue) {
  const parsed = parseStateLabel(option);
  if (!parsed.state || !STATE_SPLIT_TYPES.has(typeValue)) return parsed.displayLabel;

  // global results drop the source prefix, so add a short state cue back for disambiguation
  return `${parsed.displayLabel} (${parsed.state === 'Oregon' ? 'OR' : 'WA'})`;
}

function parseStateLabel(option) {
  // accept either an option object or a bare label from callers
  const label = `${option?.label ?? option ?? ''}`;
  const match = label.match(STATE_LABEL_PREFIX);

  // an explicit state field wins when the source also embeds a prefix in its label
  const state = normalizeStateAbbreviation(option?.state) || (match
    ? match[1]
    : null);
  return {
    state: state === 'OR' ? 'Oregon' : state === 'WA' ? 'Washington' : null,
    displayLabel: match ? match[2] : label,
  };
}

function normalizeStateAbbreviation(state) {
  // provider payloads use both postal abbreviations and full state names
  const value = `${state ?? ''}`.trim().toUpperCase();
  if (value === 'OR' || value === 'WA') return value;
  if (value === 'OREGON') return 'OR';
  if (value === 'WASHINGTON') return 'WA';
  return null;
}

// "All" options with a full summary report show bold with a grey PDF icon after the name
function setOptionLabel(button, label, item) {
  // the list's hover preview reads the option back from its row
  button.dataset.value = `${item.value}`;
  if (!item.report) {
    button.textContent = label;
    return;
  }

  button.classList.add('filter-panel__item--report');
  const text = document.createElement('span');
  text.className = 'filter-panel__item-label';
  text.textContent = label;
  const icon = tooltipIcon('You can print a full report of this coverage', 'fa-solid fa-file-pdf');
  icon.classList.add('filter-panel__report-icon');
  button.append(text, icon);
}

// an icon inside a row that shows `text` on hover; a span, since a button cannot hold a button
function tooltipIcon(text, iconClass) {
  const icon = document.createElement('span');
  icon.className = 'info-button';
  icon.dataset.tooltip = text;
  icon.innerHTML = `<i class="${iconClass}" aria-hidden="true"></i>`;
  return icon;
}

function createOptionButton({ id, selected, focusable, stepped = false, onClick }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = id;
  button.className = stepped ? 'filter-panel__item filter-panel__item--step' : 'filter-panel__item';
  button.setAttribute('role', 'option');
  button.setAttribute('aria-selected', `${selected}`);

  // keep one option in the tab order, preferring the current selection
  button.tabIndex = focusable ? 0 : -1;
  button.addEventListener('click', onClick);
  return button;
}

function renderItems(list, items, selectedValue, onChoose, { indentMembers = false } = {}) {
  // replace old nodes so indices and labels stay aligned with the current filtered array
  list.replaceChildren();
  // indent only while the "All" row is shown, e.g. not when a search hides it
  const indent = indentMembers && items.some((item) => item.combined);
  items.forEach((item, index) => {
    const selected = `${item.value}` === `${selectedValue}`;
    const button = createOptionButton({
      id: `${list.id}-option-${index}`,
      selected,
      focusable: selected || (selectedValue == null && index === 0),
      stepped: Boolean(item.opens),
      onClick: () => onChoose(item),
    });
    setOptionLabel(button, item.displayLabel ?? item.label, item);
    if (indent && !item.combined) button.classList.add('filter-panel__item--member');
    list.append(button);
  });
}

function folderKey(path) {
  return path.join('/');
}

// types with a group path nest inside collapsible folders, in the order first listed
function renderTypeTree(list, types, selectedValue, openFolders, onChoose) {
  const root = { entries: [] };
  for (const type of types) {
    let node = root;
    (type.group ?? []).forEach((name, depth) => {
      let folder = node.entries.find((entry) => entry.folder && entry.name === name);
      if (!folder) {
        folder = { folder: true, name, path: type.group.slice(0, depth + 1), entries: [] };
        node.entries.push(folder);
      }

      node = folder;
    });

    node.entries.push({ type });
  }

  list.replaceChildren();
  let index = 0;
  const build = (node, container) => {
    for (const entry of node.entries) {
      if (!entry.folder) {
        const selected = `${entry.type.value}` === `${selectedValue}`;
        const button = createOptionButton({
          id: `${list.id}-option-${index}`,
          selected,
          focusable: selected || (selectedValue == null && index === 0),
          stepped: true,
          onClick: () => onChoose(entry.type),
        });
        index += 1;
        button.textContent = entry.type.label;
        if (entry.type.info) {
          // the name and its (i) share a span so the step arrow stays at the far end
          const label = document.createElement('span');
          label.append(entry.type.label, ' ', tooltipIcon(entry.type.info, 'fa-regular fa-circle-info'));
          button.replaceChildren(label);
        }
        container.append(button);
        continue;
      }

      const key = folderKey(entry.path);
      const group = createDisclosure(entry.name, {
        id: `${list.id}-folder-${list.querySelectorAll('.filter-panel__group').length + 1}`,
        open: openFolders.has(key),
        className: 'filter-panel__group',
        onToggle: (open) => (open ? openFolders.add(key) : openFolders.delete(key)),
      });

      container.append(group.element);
      build(entry, group.items);
    }
  };

  build(root, list);
}

function renderGroupedItems(list, items, selectedValue, onChoose, { query = '' } = {}) {
  // rebuild groups from visible matches so empty buckets do not take up space
  list.replaceChildren();
  const groups = new Map([
    ['Oregon', []],
    ['Washington', []],
  ]);
  const ungrouped = [];

  for (const item of items) {
    const parsed = parseStateLabel(item);
    const entry = { ...item, displayLabel: parsed.displayLabel };
    if (item.group) {
      // named groups are added in the order their first option arrives
      if (!groups.has(item.group)) groups.set(item.group, []);
      groups.get(item.group).push(entry);
    } else if (parsed.state && groups.has(parsed.state)) {
      groups.get(parsed.state).push(entry);
    } else {
      ungrouped.push(entry);
    }
  }

  // one list-wide counter avoids duplicate ids across groups and trailing ungrouped rows
  let optionIndex = 0;
  const appendOption = (container, item) => {
    const selected = `${item.value}` === `${selectedValue}`;
    const button = createOptionButton({
      id: `${list.id}-option-${optionIndex}`,
      selected,
      focusable: selected || (selectedValue == null && optionIndex === 0),
      stepped: Boolean(item.opens),
      onClick: () => onChoose(item),
    });
    optionIndex += 1;
    setOptionLabel(button, item.displayLabel, item);
    container.append(button);
  };

  // keep state groups in a stable order even when one has no matches
  for (const [stateName, groupItems] of groups) {
    if (!groupItems.length) continue;

    // a search opens each populated bucket so matches arent hidden behind a collapsed group
    // a selection made from the map also opens its bucket so the picked row is visible
    const holdsSelection = groupItems.some((item) => `${item.value}` === `${selectedValue}`);
    const expanded = Boolean(query) || holdsSelection || groupExpandedState.get(stateName) === true;
    if (query) groupExpandedState.set(stateName, true);

    const group = createDisclosure(stateName, {
      id: `${list.id}-${idFromLabel(stateName)}-items`,
      open: expanded,
      className: 'filter-panel__group',
      onToggle: (open) => groupExpandedState.set(stateName, open),
    });

    for (const item of groupItems) appendOption(group.items, item);
    list.append(group.element);
  }

  // keep unknown or future state labels after the named buckets
  for (const item of ungrouped) appendOption(list, item);
}

// preserve each bucket choice while option rows rerender during search
const groupExpandedState = new Map();

function renderSearchResults(list, items, selectedValue, onChoose) {
  // search results can represent either a category drilldown or a direct option pick
  list.replaceChildren();
  items.forEach((item, index) => {
    // selected state belongs only to an option hit in the current category
    const selected = item.kind === 'option' && `${item.option.value}` === `${selectedValue}`;
    const button = createOptionButton({
      id: `${list.id}-option-${index}`,
      selected,
      focusable: selected || (selectedValue == null && index === 0),
      stepped: item.kind === 'type',
      onClick: () => onChoose(item),
    });
    // an option hit previews on the map like a row in its own type's list
    if (item.kind === 'option') {
      button.dataset.previewType = item.type.value;
      button.dataset.previewValue = `${item.option.value}`;
    }

    const label = document.createElement('span');
    label.className = 'filter-panel__item-label';
    label.textContent = item.label;
    button.append(label);

    if (item.meta) {
      // expose the parent category alongside an option hit from global search
      const meta = document.createElement('span');
      meta.className = 'filter-panel__item-meta';
      meta.textContent = item.meta;
      button.append(meta);
    }

    list.append(button);
  });
}

const OPTION_SEARCH_ALIASES = {
  'eugene water & electric board': ['eweb'],
  'portland general electric': ['pge', 'portland general'],
  'pacific power (pacificorp)': ['pacific power', 'pacificorp'],
  'puget sound energy': ['pse'],
};

function optionMatchesQuery(option, query) {
  const label = `${option.label}`.toLowerCase();
  const displayLabel = parseStateLabel(option).displayLabel.toLowerCase();
  const tokens = [label, displayLabel];

  // provider abbreviations arent in source labels, so add aliases only for those known names
  for (const [target, aliases] of Object.entries(OPTION_SEARCH_ALIASES)) {
    if (label.includes(target)) tokens.push(...aliases);
  }

  return tokens.join(' ').includes(query);
}

function moveListFocus(list, event) {
  // rows inside a collapsed group cannot take focus, so skip them
  const items = visibleRows(list);
  if (!items.length) return;

  // use the first result as the arrow-key anchor when focus is on a group toggle
  const current = Math.max(0, items.indexOf(document.activeElement));
  let next = -1;

  // arrow keys wrap; home and end jump to the list boundaries
  if (event.key === 'ArrowDown') next = (current + 1) % items.length;
  else if (event.key === 'ArrowUp') next = (current - 1 + items.length) % items.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = items.length - 1;
  if (next < 0) return;
  event.preventDefault();

  // keep a single list option in the tab order after arrow-key movement
  for (const item of items) item.tabIndex = -1;
  items[next].tabIndex = 0;
  items[next].focus();
}
