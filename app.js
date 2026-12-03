// App State
let appData = {
  lists: [
    { id: 'list_1', name: 'Standard Liste' }
  ],
  groups: {
    'list_1': []
  },
  items: {
    'list_1': [
      { id: 'item_1', text: 'Äpfel', done: false, groupId: null },
      { id: 'item_2', text: 'Brot', done: false, groupId: null }
    ]
  },
  currentListId: 'list_1'
};

let collapsedGroups = {}; // store locally

// Initialize Firebase
const firebaseConfig = {
  databaseURL: "https://einkaufsliste-15d81-default-rtdb.europe-west1.firebasedatabase.app/"
};
firebase.initializeApp(firebaseConfig);
const database = firebase.database();
const dbRef = database.ref('shopsync_data');

let isIncomingFirebaseUpdate = false;
let editingItemId = null;
let revivingItemId = null;
let recognition = null;
let isRecording = false;
let sortableInstances = [];

// DOM Elements
const elements = {
  listSelector: document.getElementById('listSelector'),
  addListBtn: document.getElementById('addListBtn'),
  currentListName: document.getElementById('currentListName'),
  printListName: document.getElementById('printListName'),
  resetListBtn: document.getElementById('resetListBtn'),
  printBtn: document.getElementById('printBtn'),
  deleteListBtn: document.getElementById('deleteListBtn'),
  addGroupBtn: document.getElementById('addGroupBtn'),
  newItemInput: document.getElementById('newItemInput'),
  newItemGroupSelect: document.getElementById('newItemGroupSelect'),
  addItemBtn: document.getElementById('addItemBtn'),
  micBtn: document.getElementById('micBtn'),
  groupsContainer: document.getElementById('groupsContainer'),
  archiveSection: document.getElementById('archiveSection'),
  archiveHeader: document.getElementById('archiveHeader'),
  archiveToggleIcon: document.getElementById('archiveToggleIcon'),
  archiveCount: document.getElementById('archiveCount'),
  archiveList: document.getElementById('archiveList'),
  trashZone: document.getElementById('trashZone'),
  newListModal: document.getElementById('newListModal'),
  newListNameInput: document.getElementById('newListNameInput'),
  cancelListBtn: document.getElementById('cancelListBtn'),
  confirmListBtn: document.getElementById('confirmListBtn'),
  newGroupModal: document.getElementById('newGroupModal'),
  newGroupNameInput: document.getElementById('newGroupNameInput'),
  cancelGroupBtn: document.getElementById('cancelGroupBtn'),
  confirmGroupBtn: document.getElementById('confirmGroupBtn'),
  editItemModal: document.getElementById('editItemModal'),
  editItemNameInput: document.getElementById('editItemNameInput'),
  cancelEditBtn: document.getElementById('cancelEditBtn'),
  confirmEditBtn: document.getElementById('confirmEditBtn'),
  reviveItemModal: document.getElementById('reviveItemModal'),
  reviveItemGroupSelect: document.getElementById('reviveItemGroupSelect'),
  cancelReviveBtn: document.getElementById('cancelReviveBtn'),
  confirmReviveBtn: document.getElementById('confirmReviveBtn')
};

// Initialize App
function init() {
  loadData();
  setupEventListeners();
  setupSpeechRecognition();
}

function normalizeItemText(str) {
  return (str || '').trim().replace(/[.,!?:;]+$/, '').toLowerCase();
}

function setupSpeechRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    console.warn("Spracherkennung wird nicht unterstützt.");
    return;
  }
  
  recognition = new SpeechRecognition();
  recognition.lang = 'de-DE';
  recognition.continuous = false; 
  recognition.interimResults = false;

  recognition.onresult = (event) => {
    const transcript = event.results[0][0].transcript.trim();
    if (transcript) {
      const groups = appData.groups[appData.currentListId] || [];
      if (groups.length === 0) {
        alert("Bitte erstelle zuerst eine Gruppe, bevor du Artikel hinzufügst!");
        return;
      }
      const groupId = elements.newItemGroupSelect.value;
      addOrReviveItem(transcript, groupId);
    }
  };

  recognition.onstart = () => {
    isRecording = true;
    if(elements.micBtn) elements.micBtn.classList.add('recording');
  };

  recognition.onend = () => {
    isRecording = false;
    if(elements.micBtn) elements.micBtn.classList.remove('recording');
  };

  recognition.onerror = (event) => {
    console.error("Speech Recognition Error:", event.error);
    isRecording = false;
    if(elements.micBtn) elements.micBtn.classList.remove('recording');
  };
}

function loadData() {
  const stored = localStorage.getItem('shopsync_data');
  if (stored) {
    appData = JSON.parse(stored);
    ensureAppDataIntegrity();
  }

  dbRef.on('value', (snapshot) => {
    const data = snapshot.val();
    if (data) {
      isIncomingFirebaseUpdate = true;
      appData = data;
      ensureAppDataIntegrity();
      localStorage.setItem('shopsync_data', JSON.stringify(appData));
      renderApp(); 
      setTimeout(() => { isIncomingFirebaseUpdate = false; }, 50);
    }
  });
}

function ensureAppDataIntegrity() {
  if (!appData) appData = { lists: [], groups: {}, items: {}, currentListId: null };
  if (!appData.lists) appData.lists = [];
  if (!appData.groups) appData.groups = {};
  if (!appData.items) appData.items = {};
  
  if (appData.lists.length === 0) {
    const id = 'list_default';
    appData.lists.push({ id, name: 'Meine Liste' });
    appData.groups[id] = [];
    appData.items[id] = [];
    appData.currentListId = id;
  }

  let migrated = false;
  appData.lists.forEach(l => {
    if (!appData.groups[l.id]) appData.groups[l.id] = [];
    if (!appData.items[l.id]) appData.items[l.id] = [];
    
    // Migrate: All active items without a group go to archive
    appData.items[l.id].forEach(item => {
      if (!item.done && (!item.groupId || item.groupId === 'unassigned')) {
        item.done = true;
        item.groupId = null;
        migrated = true;
      }
    });

    // Deduplication: Clean up duplicate items (case-insensitive)
    const seenActive = new Set();
    const seenArchived = new Set();
    const cleanItems = [];

    // Pass 1: Keep unique active items
    appData.items[l.id].forEach(item => {
      const key = normalizeItemText(item.text);
      if (!key) return;
      if (!item.done) {
        if (!seenActive.has(key)) {
          seenActive.add(key);
          cleanItems.push(item);
        } else {
          migrated = true;
        }
      }
    });

    // Sort archived items so that items with a valid group come first
    const archivedItems = appData.items[l.id].filter(i => i.done);
    archivedItems.sort((a, b) => {
      const aHasGroup = a.groupId && appData.groups[l.id].some(g => g.id === a.groupId) ? 1 : 0;
      const bHasGroup = b.groupId && appData.groups[l.id].some(g => g.id === b.groupId) ? 1 : 0;
      return bHasGroup - aHasGroup;
    });

    // Pass 2: Keep unique archived items (only if not already active)
    archivedItems.forEach(item => {
      const key = normalizeItemText(item.text);
      if (!key) return;
      if (!seenActive.has(key) && !seenArchived.has(key)) {
        seenArchived.add(key);
        cleanItems.push(item);
      } else {
        migrated = true;
      }
    });

    if (cleanItems.length !== appData.items[l.id].length) {
      appData.items[l.id] = cleanItems;
      migrated = true;
    }
  });

  if (migrated && !isIncomingFirebaseUpdate) {
    saveData();
  }
}

function saveData() {
  localStorage.setItem('shopsync_data', JSON.stringify(appData));
  if (!isIncomingFirebaseUpdate) {
    dbRef.set(appData).catch(err => console.error("Firebase Sync Error", err));
  }
}

function renderApp() {
  ensureAppDataIntegrity();
  renderListSelector();
  renderCurrentList();
  
  if (!appData.lists.find(l => l.id === appData.currentListId)) {
    if (appData.lists.length > 0) {
      appData.currentListId = appData.lists[0].id;
      renderApp();
    }
  }
}

function renderListSelector() {
  elements.listSelector.innerHTML = '';
  appData.lists.forEach(list => {
    const opt = document.createElement('option');
    opt.value = list.id;
    opt.textContent = list.name;
    if (list.id === appData.currentListId) {
      opt.selected = true;
    }
    elements.listSelector.appendChild(opt);
  });

  const curr = appData.lists.find(l => l.id === appData.currentListId);
  if (curr) {
    elements.currentListName.textContent = curr.name;
    elements.printListName.textContent = curr.name;
  }
}

function populateGroupSelect(selectElement) {
  const currentVal = selectElement.value;
  selectElement.innerHTML = '';
  const groups = appData.groups[appData.currentListId] || [];
  
  if (groups.length === 0) {
    const opt = document.createElement('option');
    opt.value = "";
    opt.textContent = "Keine Gruppen vorhanden";
    opt.disabled = true;
    opt.selected = true;
    selectElement.appendChild(opt);
  } else {
    groups.forEach(g => {
      const opt = document.createElement('option');
      opt.value = g.id;
      opt.textContent = g.name;
      selectElement.appendChild(opt);
    });
    if (currentVal && Array.from(selectElement.options).some(o => o.value === currentVal)) {
      selectElement.value = currentVal;
    }
  }
}

function renderCurrentList() {
  elements.groupsContainer.innerHTML = '';
  elements.archiveList.innerHTML = '';
  
  populateGroupSelect(elements.newItemGroupSelect);
  populateGroupSelect(elements.reviveItemGroupSelect);
  
  const items = appData.items[appData.currentListId] || [];
  const groups = appData.groups[appData.currentListId] || [];
  
  const activeItems = items.filter(i => !i.done);
  const archivedItems = items.filter(i => i.done);

  const itemsByGroup = { unassigned: [] };
  groups.forEach(g => itemsByGroup[g.id] = []);
  
  activeItems.forEach(item => {
    if (item.groupId && itemsByGroup[item.groupId]) {
      itemsByGroup[item.groupId].push(item);
    } else {
      itemsByGroup.unassigned.push(item);
    }
  });

  groups.forEach(group => {
    const groupEl = createGroupElement(group.id, group.name, itemsByGroup[group.id]);
    elements.groupsContainer.appendChild(groupEl);
  });
  
  if (itemsByGroup.unassigned.length > 0) {
    const unassignedEl = createGroupElement('unassigned', 'Ungruppiert (Fehlerhaft)', itemsByGroup.unassigned);
    elements.groupsContainer.appendChild(unassignedEl);
  }

  archivedItems.forEach(item => {
    const li = createListItemElement(item, true);
    elements.archiveList.appendChild(li);
  });
  
  elements.archiveCount.textContent = archivedItems.length;
  if (archivedItems.length > 0) {
    elements.archiveSection.style.display = 'block';
  } else {
    elements.archiveSection.style.display = 'none';
  }
  
  setupSortable(); 
  updateResetButtonState();
}

function createGroupElement(groupId, groupName, groupItems) {
  const div = document.createElement('div');
  div.className = `group-wrapper ${groupItems.length === 0 ? 'empty-group' : ''}`;
  div.dataset.id = groupId;
  
  const isUnassigned = groupId === 'unassigned';
  const hasOtherGroups = appData.groups[appData.currentListId].length > 0;
  const isCollapsed = collapsedGroups[groupId] || false;
  
  let headerHtml = '';
  if (!isUnassigned || hasOtherGroups) {
    headerHtml = `
      <div class="group-header no-print">
        <div class="group-toggle" data-id="${groupId}">
          <i class="ph ph-caret-${isCollapsed ? 'right' : 'down'}"></i>
        </div>
        <div class="${isUnassigned ? '' : 'group-drag-handle'}">
          ${isUnassigned ? '' : '<i class="ph ph-dots-six-vertical"></i>'}
        </div>
        <h3>${escapeHTML(groupName)}</h3>
        ${isUnassigned ? '' : `<button class="icon-btn del-group-btn" data-id="${groupId}" style="width: 32px; height: 32px; background: transparent; color: var(--danger);"><i class="ph ph-trash"></i></button>`}
      </div>
      <h3 class="print-only print-title" style="font-size: 14pt; margin-top: 10px; border: none; padding-bottom: 2px;">${escapeHTML(groupName)}</h3>
    `;
  }
  
  div.innerHTML = `
    ${headerHtml}
    <ul class="shopping-list group-list group-content ${isCollapsed ? 'collapsed' : ''}" data-group-id="${groupId}">
    </ul>
  `;
  
  const ul = div.querySelector('.shopping-list');
  groupItems.forEach(item => {
    ul.appendChild(createListItemElement(item, false));
  });
  
  const toggleBtn = div.querySelector('.group-toggle');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      collapsedGroups[groupId] = !collapsedGroups[groupId];
      renderCurrentList();
    });
  }

  const delBtn = div.querySelector('.del-group-btn');
  if (delBtn) {
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteGroup(groupId);
    });
  }
  
  return div;
}

function createListItemElement(item, isArchived) {
  const li = document.createElement('li');
  li.className = `list-item ${isArchived ? 'done' : ''}`;
  li.dataset.id = item.id;

  const hasQty = item.quantity !== undefined && item.quantity !== null && item.quantity > 0;
  li.innerHTML = `
    <div class="drag-handle" title="Gedrückt halten zum Verschieben">
      <i class="ph ph-dots-six-vertical" style="font-size: 1.5rem;"></i>
    </div>
    <div class="checkbox-visual">
      <i class="ph-bold ph-check"></i>
    </div>
    <div class="item-controls qty-control">
      <button class="qty-btn minus" style="display: ${hasQty ? 'flex' : 'none'};" data-id="${item.id}">-</button>
      <span class="qty-value">${hasQty ? item.quantity : ''}</span>
      <button class="qty-btn plus" data-id="${item.id}">+</button>
    </div>
    <span class="item-text">${escapeHTML(item.text)}</span>
    <div class="item-actions">
      <button class="edit-btn" data-id="${item.id}" title="Bearbeiten"><i class="ph ph-pencil"></i></button>
      <button class="del-btn" data-id="${item.id}" title="Löschen"><i class="ph ph-trash"></i></button>
    </div>
  `;

  const plusBtn = li.querySelector('.qty-btn.plus');
  const minusBtn = li.querySelector('.qty-btn.minus');
  const editBtn = li.querySelector('.edit-btn');
  const delBtn = li.querySelector('.del-btn');
  
  plusBtn.addEventListener('click', (e) => { e.stopPropagation(); increaseQty(item.id); });
  minusBtn.addEventListener('click', (e) => { e.stopPropagation(); decreaseQty(item.id); });
  editBtn.addEventListener('click', (e) => { e.stopPropagation(); openEditModal(item.id); });
  delBtn.addEventListener('click', (e) => { e.stopPropagation(); deleteItem(item.id); });

  li.addEventListener('click', (e) => {
    if (e.target.closest('.drag-handle') || e.target.closest('.item-controls') || e.target.closest('.item-actions')) return;
    toggleItem(item.id);
  });
  
  return li;
}

function updateResetButtonState() {
  const items = appData.items[appData.currentListId] || [];
  if (items.length === 0) {
    elements.resetListBtn.style.background = 'var(--success)';
    return;
  }
  const allDone = items.every(item => item.done);
  if (allDone) {
    elements.resetListBtn.style.background = '#9ca3af';
    elements.resetListBtn.title = "Alle Artikel wieder aktivieren";
  } else {
    elements.resetListBtn.style.background = 'var(--success)';
    elements.resetListBtn.title = "Alle abgehakten Artikel wieder aktivieren";
  }
}

function escapeHTML(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function toggleAllItems() {
  const items = appData.items[appData.currentListId] || [];
  if (items.length === 0) return;
  const hasDoneItems = items.some(item => item.done);
  items.forEach(item => { item.done = !hasDoneItems; });
  saveData();
  renderCurrentList();
}

function toggleItem(itemId) {
  const items = appData.items[appData.currentListId];
  const groups = appData.groups[appData.currentListId] || [];
  const item = items.find(i => i.id === itemId);
  if (item) {
    if (item.done) {
      // Trying to revive from archive
      const lowerText = normalizeItemText(item.text);
      // Clean up any other duplicates in archive with same text
      appData.items[appData.currentListId] = items.filter(i => i === item || !(i.done && normalizeItemText(i.text) === lowerText));

      const groupExists = item.groupId && groups.some(g => g.id === item.groupId);
      if (groupExists) {
        item.done = false;
        const idx = appData.items[appData.currentListId].indexOf(item);
        if (idx > -1) {
          appData.items[appData.currentListId].splice(idx, 1);
          appData.items[appData.currentListId].unshift(item);
        }
        if (item.groupId && collapsedGroups[item.groupId]) {
          collapsedGroups[item.groupId] = false;
        }
        saveData();
        renderCurrentList();
      } else {
        if (groups.length === 0) {
          alert("Bitte erstelle zuerst eine Gruppe, um diesen Artikel wiederherzustellen!");
          return;
        }
        revivingItemId = itemId;
        elements.reviveItemModal.classList.add('active');
        if (elements.reviveItemGroupSelect.options.length > 0) {
           elements.reviveItemGroupSelect.selectedIndex = 0;
        }
      }
    } else {
      item.done = true;
      saveData();
      renderCurrentList();
    }
  }
}

function addOrReviveItem(text, targetGroupId) {
  const cleanText = (text || '').trim().replace(/[.,!?:;]+$/, '').trim();
  if (!cleanText) return;

  const currentListId = appData.currentListId;
  if (!appData.items[currentListId]) appData.items[currentListId] = [];
  const items = appData.items[currentListId];
  const groups = appData.groups[currentListId] || [];
  const lowerText = normalizeItemText(cleanText);

  // 1. Is it already active in the list?
  const existingActive = items.find(i => !i.done && normalizeItemText(i.text) === lowerText);
  if (existingActive) {
    // Remove any leftover duplicate copies in the archive
    appData.items[currentListId] = items.filter(i => !(i.done && normalizeItemText(i.text) === lowerText));
    
    // Uncollapse its group so it's visible to the user
    if (existingActive.groupId && collapsedGroups[existingActive.groupId]) {
      collapsedGroups[existingActive.groupId] = false;
    }
    saveData();
    renderCurrentList();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }

  // 2. Is it in the archive? Revive it!
  const archivedMatches = items.filter(i => i.done && normalizeItemText(i.text) === lowerText);
  if (archivedMatches.length > 0) {
    // Prefer match that already has a valid group
    archivedMatches.sort((a, b) => {
      const aHasGroup = a.groupId && groups.some(g => g.id === a.groupId) ? 1 : 0;
      const bHasGroup = b.groupId && groups.some(g => g.id === b.groupId) ? 1 : 0;
      return bHasGroup - aHasGroup;
    });

    const itemToRevive = archivedMatches[0];
    itemToRevive.done = false;

    // Keep stored group if still valid, otherwise use selected group
    const groupExists = itemToRevive.groupId && groups.some(g => g.id === itemToRevive.groupId);
    if (!groupExists && targetGroupId) {
      itemToRevive.groupId = targetGroupId;
    }

    // Uncollapse group if collapsed
    if (itemToRevive.groupId && collapsedGroups[itemToRevive.groupId]) {
      collapsedGroups[itemToRevive.groupId] = false;
    }

    // Remove any additional duplicate copies in the archive
    const extraDuplicates = archivedMatches.slice(1);
    if (extraDuplicates.length > 0) {
      appData.items[currentListId] = appData.items[currentListId].filter(i => !extraDuplicates.includes(i));
    }

    // Move revived item to the top of active items
    const currentIndex = appData.items[currentListId].indexOf(itemToRevive);
    if (currentIndex > -1) {
      appData.items[currentListId].splice(currentIndex, 1);
      appData.items[currentListId].unshift(itemToRevive);
    }

    saveData();
    renderCurrentList();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }

  // 3. Brand new item
  const newItem = {
    id: 'item_' + Date.now().toString(36) + Math.random().toString(36).substr(2),
    text: cleanText,
    done: false,
    groupId: targetGroupId
  };

  if (targetGroupId && collapsedGroups[targetGroupId]) {
    collapsedGroups[targetGroupId] = false;
  }

  appData.items[currentListId].unshift(newItem);
  saveData();
  renderCurrentList();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function addItem() {
  const groups = appData.groups[appData.currentListId] || [];
  if (groups.length === 0) {
    alert("Bitte erstelle zuerst eine Gruppe (Ordner-Symbol oben), bevor du Artikel hinzufügst!");
    return;
  }
  const text = elements.newItemInput.value.trim();
  if (!text) return;
  
  const groupId = elements.newItemGroupSelect.value;
  if (!groupId) return;
  
  addOrReviveItem(text, groupId);
  elements.newItemInput.value = '';
}

function createNewList(name) {
  const id = 'list_' + Date.now();
  appData.lists.push({ id, name });
  appData.groups[id] = [];
  appData.items[id] = [];
  appData.currentListId = id;
  saveData();
  renderApp();
}

let isDeleteListWarning = false;
let deleteConfirmTimeout = null;

function deleteCurrentList() {
  if (isDeleteListWarning) {
    appData.lists = appData.lists.filter(l => l.id !== appData.currentListId);
    delete appData.items[appData.currentListId];
    delete appData.groups[appData.currentListId];
    ensureAppDataIntegrity();
    if (appData.lists.length > 0) appData.currentListId = appData.lists[0].id;
    saveData();
    renderApp();
    elements.deleteListBtn.innerHTML = '<i class="ph ph-trash" style="font-size: 1.5rem;"></i>';
    isDeleteListWarning = false;
    clearTimeout(deleteConfirmTimeout);
    alert("Liste wurde erfolgreich gelöscht!");
  } else {
    elements.deleteListBtn.innerHTML = '<i class="ph-bold ph-warning" style="font-size: 1.5rem;"></i>';
    isDeleteListWarning = true;
    clearTimeout(deleteConfirmTimeout);
    deleteConfirmTimeout = setTimeout(() => {
      elements.deleteListBtn.innerHTML = '<i class="ph ph-trash" style="font-size: 1.5rem;"></i>';
      isDeleteListWarning = false;
    }, 3000);
  }
}

function deleteGroup(groupId) {
  if (confirm("Gruppe wirklich löschen? Enthaltene Artikel wandern ins Archiv.")) {
    appData.groups[appData.currentListId] = appData.groups[appData.currentListId].filter(g => g.id !== groupId);
    appData.items[appData.currentListId].forEach(item => {
      if (item.groupId === groupId) {
        item.groupId = null;
        item.done = true; // Send to archive
      }
    });
    saveData();
    renderCurrentList();
  }
}

function deleteItem(itemId) {
  const items = appData.items[appData.currentListId];
  appData.items[appData.currentListId] = items.filter(i => i.id !== itemId);
  saveData();
  renderCurrentList();
}

function increaseQty(itemId) {
  const item = appData.items[appData.currentListId].find(i => i.id === itemId);
  if (item) {
    if (item.quantity === undefined || item.quantity === null) {
      item.quantity = 1;
    } else {
      item.quantity += 1;
    }
    saveData();
    renderCurrentList();
  }
}

function decreaseQty(itemId) {
  const item = appData.items[appData.currentListId].find(i => i.id === itemId);
  if (item && item.quantity) {
    item.quantity -= 1;
    if (item.quantity <= 0) item.quantity = null;
    saveData();
    renderCurrentList();
  }
}

function openEditModal(itemId) {
  const item = appData.items[appData.currentListId].find(i => i.id === itemId);
  if (item) {
    editingItemId = itemId;
    elements.editItemNameInput.value = item.text;
    elements.editItemModal.classList.add('active');
    setTimeout(() => elements.editItemNameInput.focus(), 100);
  }
}

function saveEditedItem() {
  if (!editingItemId) return;
  const item = appData.items[appData.currentListId].find(i => i.id === editingItemId);
  if (item) {
    const newText = elements.editItemNameInput.value.trim();
    if (newText) {
      item.text = newText;
      saveData();
      renderCurrentList();
    }
  }
  elements.editItemModal.classList.remove('active');
  editingItemId = null;
}

function setupSortable() {
  sortableInstances.forEach(s => s.destroy());
  sortableInstances = [];

  // Group sorting
  sortableInstances.push(Sortable.create(elements.groupsContainer, {
    handle: '.group-drag-handle',
    animation: 200,
    draggable: '.group-wrapper:not([data-id="unassigned"])',
    onEnd: function () {
      const groups = appData.groups[appData.currentListId];
      const newGroups = [];
      Array.from(elements.groupsContainer.children).forEach(child => {
        const gid = child.dataset.id;
        if (gid && gid !== 'unassigned') {
          const g = groups.find(g => g.id === gid);
          if (g) newGroups.push(g);
        }
      });
      appData.groups[appData.currentListId] = newGroups;
      saveData();
    }
  }));

  // Item sorting
  const groupLists = elements.groupsContainer.querySelectorAll('.group-list');
  groupLists.forEach(ul => {
    sortableInstances.push(Sortable.create(ul, {
      group: 'shared',
      handle: '.drag-handle',
      animation: 200,
      ghostClass: 'sortable-ghost',
      dragClass: 'sortable-drag',
      delay: 200,
      delayOnTouchOnly: true,

      onStart: function () { elements.trashZone.classList.add('visible'); },
      onMove: function (evt, originalEvent) {
        if (!originalEvent) return;
        const x = originalEvent.touches ? originalEvent.touches[0].clientX : originalEvent.clientX;
        const y = originalEvent.touches ? originalEvent.touches[0].clientY : originalEvent.clientY;
        const trashRect = elements.trashZone.getBoundingClientRect();
        const inTrash = (x >= trashRect.left && x <= trashRect.right && y >= trashRect.top && y <= trashRect.bottom);
        if (inTrash) elements.trashZone.classList.add('drag-over');
        else elements.trashZone.classList.remove('drag-over');
      },
      onEnd: function (evt) {
        elements.trashZone.classList.remove('visible');
        elements.trashZone.classList.remove('drag-over');

        const originalEvent = evt.originalEvent;
        if (!originalEvent) return;
        const x = originalEvent.changedTouches ? originalEvent.changedTouches[0].clientX : originalEvent.clientX;
        const y = originalEvent.changedTouches ? originalEvent.changedTouches[0].clientY : originalEvent.clientY;
        const trashRect = elements.trashZone.getBoundingClientRect();
        const inTrash = (x >= trashRect.left && x <= trashRect.right && y >= trashRect.top && y <= trashRect.bottom);
        if (inTrash) {
          deleteItem(evt.item.dataset.id);
          return; 
        }

        const items = appData.items[appData.currentListId];
        const newItemsOrder = [];
        
        const allGroupLists = elements.groupsContainer.querySelectorAll('.group-list');
        allGroupLists.forEach(listEl => {
          const groupId = listEl.dataset.groupId === 'unassigned' ? null : listEl.dataset.groupId;
          Array.from(listEl.children).forEach(li => {
            const itemId = li.dataset.id;
            const item = items.find(i => i.id === itemId);
            if (item) {
              item.groupId = groupId;
              newItemsOrder.push(item);
            }
          });
        });
        
        const archivedItems = items.filter(i => i.done);
        appData.items[appData.currentListId] = [...newItemsOrder, ...archivedItems];
        saveData();
      }
    }));
  });
}

function setupEventListeners() {
  elements.listSelector.addEventListener('change', (e) => {
    appData.currentListId = e.target.value;
    saveData();
    renderApp();
  });
  elements.addItemBtn.addEventListener('click', addItem);
  
  if (elements.micBtn) {
    elements.micBtn.addEventListener('click', () => {
      if (!recognition) return alert("Dein Browser unterstützt leider keine Spracherkennung.");
      if (isRecording) recognition.stop();
      else try { recognition.start(); } catch(e) {}
    });
  }
  elements.newItemInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') addItem(); });
  elements.deleteListBtn.addEventListener('click', deleteCurrentList);
  elements.resetListBtn.addEventListener('click', toggleAllItems);
  elements.printBtn.addEventListener('click', () => window.print());

  // Lists Modal
  elements.addListBtn.addEventListener('click', () => {
    elements.newListNameInput.value = '';
    elements.newListModal.classList.add('active');
    setTimeout(() => elements.newListNameInput.focus(), 100);
  });
  elements.cancelListBtn.addEventListener('click', () => elements.newListModal.classList.remove('active'));
  elements.confirmListBtn.addEventListener('click', () => {
    const name = elements.newListNameInput.value.trim();
    if (name) { createNewList(name); elements.newListModal.classList.remove('active'); }
  });
  elements.newListNameInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') elements.confirmListBtn.click(); });

  // Groups Modal
  elements.addGroupBtn.addEventListener('click', () => {
    elements.newGroupNameInput.value = '';
    elements.newGroupModal.classList.add('active');
    setTimeout(() => elements.newGroupNameInput.focus(), 100);
  });
  elements.cancelGroupBtn.addEventListener('click', () => elements.newGroupModal.classList.remove('active'));
  elements.confirmGroupBtn.addEventListener('click', () => {
    const name = elements.newGroupNameInput.value.trim();
    if (name) {
      appData.groups[appData.currentListId].push({ id: 'group_' + Date.now(), name });
      saveData();
      renderCurrentList();
      elements.newGroupModal.classList.remove('active');
    }
  });
  elements.newGroupNameInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') elements.confirmGroupBtn.click(); });

  // Edit Modal
  elements.cancelEditBtn.addEventListener('click', () => {
    elements.editItemModal.classList.remove('active');
    editingItemId = null;
  });
  elements.confirmEditBtn.addEventListener('click', saveEditedItem);
  elements.editItemNameInput.addEventListener('keypress', (e) => { if (e.key === 'Enter') saveEditedItem(); });

  // Revive Modal
  elements.cancelReviveBtn.addEventListener('click', () => {
    elements.reviveItemModal.classList.remove('active');
    revivingItemId = null;
  });
  elements.confirmReviveBtn.addEventListener('click', () => {
    if (revivingItemId) {
      const items = appData.items[appData.currentListId];
      const item = items.find(i => i.id === revivingItemId);
      if (item) {
        item.done = false;
        item.groupId = elements.reviveItemGroupSelect.value;
        const lowerText = normalizeItemText(item.text);
        appData.items[appData.currentListId] = items.filter(i => i === item || !(i.done && normalizeItemText(i.text) === lowerText));

        const idx = appData.items[appData.currentListId].indexOf(item);
        if (idx > -1) {
          appData.items[appData.currentListId].splice(idx, 1);
          appData.items[appData.currentListId].unshift(item);
        }
        if (item.groupId && collapsedGroups[item.groupId]) {
          collapsedGroups[item.groupId] = false;
        }
        saveData();
        renderCurrentList();
      }
    }
    elements.reviveItemModal.classList.remove('active');
    revivingItemId = null;
  });

  // Archive toggle
  elements.archiveHeader.addEventListener('click', () => {
    const isHidden = elements.archiveList.style.display === 'none';
    elements.archiveList.style.display = isHidden ? 'flex' : 'none';
    elements.archiveToggleIcon.className = isHidden ? 'ph ph-caret-up' : 'ph ph-caret-down';
  });
}

init();
