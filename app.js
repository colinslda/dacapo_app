/*
 * Main application logic for the DaCapo PWA.
 *
 * This script manages navigation between views (répertoire, journal,
 * métronome, accordeur et agenda), persists user data in localStorage and
 * implements basic audio features (metronome and tuner) using the Web
 * Audio API. All UI rendering happens by injecting HTML into the #app
 * element and binding event listeners each time a view is rendered.
 */

(() => {
  // Application state stored in-memory and persisted to localStorage.
  let state = {
    pieces: [],
    sessions: [],
    events: []
  };

  // Keep track of which piece/session/event is being edited.
  let currentEdit = { type: null, id: null };

  // Reference to the audio context for metronome and tuner.
  let audioCtx = null;
  let metronomeInterval = null;
  let tunerRunning = false;
  let analyser = null;
  let dataArray = null;
  let mediaSource = null;

  // Helper: generate a semi‑unique identifier.
  function generateID() {
    return (
      Date.now().toString(36) + Math.random().toString(36).substring(2, 8)
    );
  }

  // Load the state from localStorage if available.
  function loadState() {
    const stored = localStorage.getItem('dacapoState');
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        // Merge parsed keys to preserve defaults if new keys are added later.
        state = Object.assign(state, parsed);
      } catch (e) {
        console.error('Erreur lors du chargement des données stockées', e);
      }
    }
  }

  // Save the current state back to localStorage.
  function saveState() {
    localStorage.setItem('dacapoState', JSON.stringify(state));
  }

  // Navigation: switch between views by view name.
  function setView(view) {
    // Highlight the active tab.
    document.querySelectorAll('nav button').forEach(btn => {
      if (btn.dataset.view === view) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });
    // Render corresponding view.
    switch (view) {
      case 'repertoire':
        renderRepertoire();
        break;
      case 'journal':
        renderJournal();
        break;
      case 'metronome':
        renderMetronome();
        break;
      case 'tuner':
        renderTuner();
        break;
      case 'agenda':
        renderAgenda();
        break;
      default:
        renderRepertoire();
    }
  }

  /**
   * Render the Répertoire view. Displays the list of pieces with edit and
   * deletion controls and a form for adding or editing a piece.
   */
  function renderRepertoire() {
    const app = document.getElementById('app');
    // Construct the base layout.
    app.innerHTML = `
      <section id="repertoire-view">
        <h2>Répertoire</h2>
        <div id="pieces-container"></div>
        <button id="add-piece-btn" class="button-primary">Ajouter une pièce</button>
        <div id="piece-form-container" style="display:none;">
          <h3 id="piece-form-title">Ajouter une pièce</h3>
          <form id="piece-form">
            <div class="form-group">
              <label for="piece-title">Titre</label>
              <input type="text" id="piece-title" required />
            </div>
            <div class="form-group">
              <label for="piece-composer">Compositeur</label>
              <input type="text" id="piece-composer" required />
            </div>
            <div class="form-group">
              <label for="piece-status">Statut</label>
              <select id="piece-status">
                <option value="in_progress">En cours</option>
                <option value="completed">Terminée</option>
              </select>
            </div>
            <div class="form-group">
              <label for="piece-start">Date de début</label>
              <input type="date" id="piece-start" />
            </div>
            <div class="form-group">
              <label for="piece-notes">Notes</label>
              <textarea id="piece-notes" rows="3"></textarea>
            </div>
            <div class="button-group">
              <button type="submit" class="button-primary">Enregistrer</button>
              <button type="button" id="cancel-piece" class="button-primary">Annuler</button>
            </div>
          </form>
        </div>
      </section>
    `;
    // Populate the pieces list.
    populatePiecesList();
    // Button handlers.
    document.getElementById('add-piece-btn').addEventListener('click', () => {
      showPieceForm();
    });
    document.getElementById('cancel-piece').addEventListener('click', () => {
      hidePieceForm();
    });
    document.getElementById('piece-form').addEventListener('submit', e => {
      e.preventDefault();
      savePieceFromForm();
    });
  }

  // Fill the pieces container with current pieces.
  function populatePiecesList() {
    const container = document.getElementById('pieces-container');
    if (!container) return;
    if (state.pieces.length === 0) {
      container.innerHTML = '<p>Aucune pièce enregistrée.</p>';
      return;
    }
    container.innerHTML = '';
    // Sort by started date if available.
    const sorted = state.pieces.slice().sort((a, b) => {
      return (a.started || '').localeCompare(b.started || '');
    });
    sorted.forEach(piece => {
      const div = document.createElement('div');
      div.className = 'list-item';
      div.innerHTML = `
        <div style="flex:1;">
          <strong>${piece.title}</strong><br />
          <small>${piece.composer || ''}</small><br />
          <small>${piece.status === 'completed' ? 'Terminée' : 'En cours'}</small>
        </div>
        <div class="button-group">
          <button class="button-primary edit-piece-btn" data-id="${piece.id}">Modifier</button>
          <button class="button-primary delete-piece-btn" data-id="${piece.id}">Supprimer</button>
        </div>
      `;
      container.appendChild(div);
    });
    // Attach handlers after creation.
    container.querySelectorAll('.edit-piece-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        editPiece(id);
      });
    });
    container.querySelectorAll('.delete-piece-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        deletePiece(id);
      });
    });
  }

  // Show the piece form for adding a new piece or editing an existing one.
  function showPieceForm(piece) {
    const container = document.getElementById('piece-form-container');
    const titleEl = document.getElementById('piece-form-title');
    if (piece) {
      // editing
      currentEdit = { type: 'piece', id: piece.id };
      titleEl.textContent = 'Modifier la pièce';
      document.getElementById('piece-title').value = piece.title;
      document.getElementById('piece-composer').value = piece.composer || '';
      document.getElementById('piece-status').value = piece.status;
      document.getElementById('piece-start').value = piece.started || '';
      document.getElementById('piece-notes').value = piece.notes || '';
    } else {
      currentEdit = { type: 'piece', id: null };
      titleEl.textContent = 'Ajouter une pièce';
      document.getElementById('piece-title').value = '';
      document.getElementById('piece-composer').value = '';
      document.getElementById('piece-status').value = 'in_progress';
      document.getElementById('piece-start').value = '';
      document.getElementById('piece-notes').value = '';
    }
    container.style.display = 'block';
    // Scroll to the form for better UX.
    container.scrollIntoView({ behavior: 'smooth' });
  }

  // Hide the piece form.
  function hidePieceForm() {
    const container = document.getElementById('piece-form-container');
    if (container) container.style.display = 'none';
    currentEdit = { type: null, id: null };
  }

  // Save the piece based on the form contents.
  function savePieceFromForm() {
    const title = document.getElementById('piece-title').value.trim();
    const composer = document.getElementById('piece-composer').value.trim();
    const status = document.getElementById('piece-status').value;
    const started = document.getElementById('piece-start').value;
    const notes = document.getElementById('piece-notes').value.trim();
    if (!title) {
      alert('Le titre est requis.');
      return;
    }
    if (currentEdit.type === 'piece' && currentEdit.id) {
      // Update existing
      const idx = state.pieces.findIndex(p => p.id === currentEdit.id);
      if (idx !== -1) {
        state.pieces[idx] = {
          id: currentEdit.id,
          title,
          composer,
          status,
          started,
          notes
        };
      }
    } else {
      // Add new
      state.pieces.push({
        id: generateID(),
        title,
        composer,
        status,
        started,
        notes
      });
    }
    saveState();
    hidePieceForm();
    populatePiecesList();
  }

  // Trigger edit for a given piece id.
  function editPiece(id) {
    const piece = state.pieces.find(p => p.id === id);
    if (piece) {
      showPieceForm(piece);
    }
  }

  // Delete a piece by id after confirmation.
  function deletePiece(id) {
    if (confirm('Supprimer cette pièce ?')) {
      state.pieces = state.pieces.filter(p => p.id !== id);
      // Also remove associated journal entries referencing this pieceId.
      state.sessions = state.sessions.filter(s => s.pieceId !== id);
      saveState();
      populatePiecesList();
    }
  }

  /**
   * Render the Journal view. Displays practice sessions with the ability
   * to add new sessions. Each session records a date/time, associated piece and
   * free‑form notes. Sessions are sorted newest first.
   */
  function renderJournal() {
    const app = document.getElementById('app');
    app.innerHTML = `
      <section id="journal-view">
        <h2>Journal de répétitions</h2>
        <div id="sessions-container"></div>
        <button id="add-session-btn" class="button-primary">Ajouter une répétition</button>
        <div id="session-form-container" style="display:none;">
          <h3 id="session-form-title">Ajouter une répétition</h3>
          <form id="session-form">
            <div class="form-group">
              <label for="session-date">Date et heure</label>
              <input type="datetime-local" id="session-date" required />
            </div>
            <div class="form-group">
              <label for="session-piece">Pièce</label>
              <select id="session-piece"></select>
            </div>
            <div class="form-group">
              <label for="session-notes">Notes</label>
              <textarea id="session-notes" rows="3"></textarea>
            </div>
            <div class="button-group">
              <button type="submit" class="button-primary">Enregistrer</button>
              <button type="button" id="cancel-session" class="button-primary">Annuler</button>
            </div>
          </form>
        </div>
      </section>
    `;
    populateSessionsList();
    // Fill the piece select with available pieces.
    populateSessionPieceSelect();
    document.getElementById('add-session-btn').addEventListener('click', () => {
      showSessionForm();
    });
    document.getElementById('cancel-session').addEventListener('click', () => {
      hideSessionForm();
    });
    document.getElementById('session-form').addEventListener('submit', e => {
      e.preventDefault();
      saveSessionFromForm();
    });
  }

  // Populate the sessions list.
  function populateSessionsList() {
    const container = document.getElementById('sessions-container');
    if (!container) return;
    if (state.sessions.length === 0) {
      container.innerHTML = '<p>Aucune répétition enregistrée.</p>';
      return;
    }
    // Sort by date descending.
    const sorted = state.sessions.slice().sort((a, b) => {
      return (b.date || '').localeCompare(a.date || '');
    });
    container.innerHTML = '';
    sorted.forEach(session => {
      const pieceName = session.pieceTitle || session.pieceId && (state.pieces.find(p => p.id === session.pieceId)?.title) || '';
      const div = document.createElement('div');
      div.className = 'list-item';
      const dateStr = session.date ? new Date(session.date).toLocaleString('fr-CH') : '';
      div.innerHTML = `
        <div style="flex:1;">
          <strong>${pieceName || 'Autre'}</strong><br />
          <small>${dateStr}</small><br />
          <small>${session.notes || ''}</small>
        </div>
        <div class="button-group">
          <button class="button-primary delete-session-btn" data-id="${session.id}">Supprimer</button>
        </div>
      `;
      container.appendChild(div);
    });
    container.querySelectorAll('.delete-session-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        deleteSession(id);
      });
    });
  }

  // Fill the select with pieces for the session form. Adds an option for 'Autre'.
  function populateSessionPieceSelect() {
    const select = document.getElementById('session-piece');
    if (!select) return;
    select.innerHTML = '';
    const optNone = document.createElement('option');
    optNone.value = '';
    optNone.textContent = 'Autre';
    select.appendChild(optNone);
    state.pieces.forEach(piece => {
      const opt = document.createElement('option');
      opt.value = piece.id;
      opt.textContent = piece.title;
      select.appendChild(opt);
    });
  }

  // Show session form.
  function showSessionForm(session) {
    const container = document.getElementById('session-form-container');
    const titleEl = document.getElementById('session-form-title');
    if (session) {
      currentEdit = { type: 'session', id: session.id };
      titleEl.textContent = 'Modifier la répétition';
      document.getElementById('session-date').value = session.date;
      document.getElementById('session-piece').value = session.pieceId || '';
      document.getElementById('session-notes').value = session.notes || '';
    } else {
      currentEdit = { type: 'session', id: null };
      titleEl.textContent = 'Ajouter une répétition';
      document.getElementById('session-date').value = new Date().toISOString().slice(0, 16);
      document.getElementById('session-piece').value = '';
      document.getElementById('session-notes').value = '';
    }
    container.style.display = 'block';
    container.scrollIntoView({ behavior: 'smooth' });
  }

  // Hide session form.
  function hideSessionForm() {
    const container = document.getElementById('session-form-container');
    if (container) container.style.display = 'none';
    currentEdit = { type: null, id: null };
  }

  // Save or update session.
  function saveSessionFromForm() {
    const date = document.getElementById('session-date').value;
    const pieceId = document.getElementById('session-piece').value;
    const notes = document.getElementById('session-notes').value.trim();
    let pieceTitle = '';
    if (pieceId) {
      const p = state.pieces.find(pi => pi.id === pieceId);
      pieceTitle = p ? p.title : '';
    }
    if (currentEdit.type === 'session' && currentEdit.id) {
      const idx = state.sessions.findIndex(s => s.id === currentEdit.id);
      if (idx !== -1) {
        state.sessions[idx] = {
          id: currentEdit.id,
          date,
          pieceId,
          pieceTitle,
          notes
        };
      }
    } else {
      state.sessions.push({
        id: generateID(),
        date,
        pieceId,
        pieceTitle,
        notes
      });
    }
    saveState();
    hideSessionForm();
    populateSessionsList();
  }

  // Delete a session by id.
  function deleteSession(id) {
    if (confirm('Supprimer cette répétition ?')) {
      state.sessions = state.sessions.filter(s => s.id !== id);
      saveState();
      populateSessionsList();
    }
  }

  /**
   * Render the Metronome view. Provides a simple numeric BPM selector and a
   * start/stop button. The metronome generates a short beep at the specified
   * interval using the Web Audio API.
   */
  function renderMetronome() {
    const app = document.getElementById('app');
    app.innerHTML = `
      <section id="metronome-view">
        <h2>Métronome</h2>
        <div class="metronome-controls">
          <label for="bpm-input">BPM</label>
          <input type="number" id="bpm-input" min="20" max="300" value="120" />
          <button id="metronome-toggle" class="button-primary">Démarrer</button>
        </div>
      </section>
    `;
    document.getElementById('metronome-toggle').addEventListener('click', () => {
      const bpmInput = document.getElementById('bpm-input');
      const bpm = parseInt(bpmInput.value, 10);
      if (!metronomeInterval) {
        startMetronome(bpm);
      } else {
        stopMetronome();
      }
    });
  }

  // Start the metronome at the given BPM.
  function startMetronome(bpm) {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    // Immediately beep once.
    beep();
    const interval = 60000 / bpm;
    document.getElementById('metronome-toggle').textContent = 'Arrêter';
    metronomeInterval = setInterval(() => {
      beep();
    }, interval);
  }

  // Stop the metronome.
  function stopMetronome() {
    if (metronomeInterval) {
      clearInterval(metronomeInterval);
      metronomeInterval = null;
    }
    document.getElementById('metronome-toggle').textContent = 'Démarrer';
  }

  // Produce a short beep sound.
  function beep() {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.frequency.value = 880; // A5 for a clear click
    gain.gain.setValueAtTime(1, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.1);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.1);
  }

  /**
   * Render the Tuner view. It asks the user for microphone access and
   * continuously analyses the incoming audio stream to determine the dominant
   * pitch using an auto‑correlation algorithm. The detected note, frequency
   * and detuning in cents are displayed.
   */
  function renderTuner() {
    const app = document.getElementById('app');
    app.innerHTML = `
      <section id="tuner-view">
        <h2>Accordeur</h2>
        <button id="tuner-start" class="button-primary">Démarrer</button>
        <div class="tuner-display">
          <div class="note">--</div>
          <div class="frequency"></div>
          <div class="detune"></div>
        </div>
      </section>
    `;
    document.getElementById('tuner-start').addEventListener('click', () => {
      if (!tunerRunning) {
        startTuner();
      } else {
        stopTuner();
      }
    });
  }

  // Start tuner: request microphone and begin analysing pitch.
  function startTuner() {
    if (tunerRunning) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      alert('API audio non prise en charge');
      return;
    }
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then(stream => {
        audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 2048;
        const bufferLength = analyser.fftSize;
        dataArray = new Float32Array(bufferLength);
        mediaSource = audioCtx.createMediaStreamSource(stream);
        mediaSource.connect(analyser);
        tunerRunning = true;
        document.getElementById('tuner-start').textContent = 'Arrêter';
        updatePitch();
      })
      .catch(err => {
        alert('Impossible d’accéder au micro: ' + err.message);
      });
  }

  // Stop tuner: stop analysing and reset display.
  function stopTuner() {
    tunerRunning = false;
    document.getElementById('tuner-start').textContent = 'Démarrer';
    if (mediaSource) {
      try {
        mediaSource.disconnect();
      } catch (e) {}
    }
    // Clear display
    const display = document.querySelector('.tuner-display');
    if (display) {
      display.querySelector('.note').textContent = '--';
      display.querySelector('.frequency').textContent = '';
      display.querySelector('.detune').textContent = '';
    }
  }

  // Continuously analyse the pitch and update the UI.
  function updatePitch() {
    if (!tunerRunning) return;
    analyser.getFloatTimeDomainData(dataArray);
    const pitch = autoCorrelate(dataArray, audioCtx.sampleRate);
    const noteElem = document.querySelector('.tuner-display .note');
    const freqElem = document.querySelector('.tuner-display .frequency');
    const detuneElem = document.querySelector('.tuner-display .detune');
    if (pitch === -1) {
      noteElem.textContent = '--';
      freqElem.textContent = 'Signal faible';
      detuneElem.textContent = '';
    } else {
      const noteNum = noteFromPitch(pitch);
      const noteName = noteStrings[noteNum % 12];
      const octave = Math.floor(noteNum / 12) - 1;
      noteElem.textContent = noteName + octave;
      freqElem.textContent = pitch.toFixed(1) + ' Hz';
      const cents = centsOffFromPitch(pitch, noteNum);
      detuneElem.textContent = cents === 0 ? 'Juste' : (cents > 0 ? '+' : '') + cents + ' cents';
    }
    requestAnimationFrame(updatePitch);
  }

  // Auto-correlation algorithm adapted from Chris Wilson’s pitch detection demo.
  // Returns the detected pitch in Hz, or -1 if no reliable pitch is detected.
  function autoCorrelate(buffer, sampleRate) {
    // Compute the root mean square to check if the signal is strong enough.
    let SIZE = buffer.length;
    let sum = 0;
    for (let i = 0; i < SIZE; i++) {
      const val = buffer[i];
      sum += val * val;
    }
    let rms = Math.sqrt(sum / SIZE);
    if (rms < 0.01) return -1; // too quiet
    let r1 = 0, r2 = SIZE - 1, threshold = 0.2;
    // Trim buffer from the left until we find a sample above threshold.
    for (let i = 0; i < SIZE / 2; i++) {
      if (Math.abs(buffer[i]) < threshold) {
        r1 = i;
      } else {
        break;
      }
    }
    // Trim buffer from the right.
    for (let i = 1; i < SIZE / 2; i++) {
      if (Math.abs(buffer[SIZE - i]) < threshold) {
        r2 = SIZE - i;
      } else {
        break;
      }
    }
    buffer = buffer.slice(r1, r2);
    SIZE = buffer.length;
    const c = new Array(SIZE).fill(0);
    for (let i = 0; i < SIZE; i++) {
      for (let j = 0; j < SIZE - i; j++) {
        c[i] = c[i] + buffer[j] * buffer[j + i];
      }
    }
    let d = 0;
    while (c[d] > c[d + 1]) d++;
    let maxval = -1;
    let maxpos = -1;
    for (let i = d; i < SIZE; i++) {
      if (c[i] > maxval) {
        maxval = c[i];
        maxpos = i;
      }
    }
    let T0 = maxpos;
    let x1 = c[T0 - 1];
    let x2 = c[T0];
    let x3 = c[T0 + 1];
    const a = (x1 + x3 - 2 * x2) / 2;
    const b = (x3 - x1) / 2;
    if (a) T0 = T0 - b / (2 * a);
    const freq = sampleRate / T0;
    return freq;
  }

  // Convert frequency to MIDI note number.
  function noteFromPitch(frequency) {
    const noteNum = 12 * (Math.log2(frequency / 440)) + 69;
    return Math.round(noteNum);
  }
  // Frequency of a MIDI note number.
  function frequencyFromNoteNumber(note) {
    return 440 * Math.pow(2, (note - 69) / 12);
  }
  // Difference in cents between a frequency and a note.
  function centsOffFromPitch(frequency, note) {
    return Math.floor(1200 * Math.log2(frequency / frequencyFromNoteNumber(note)));
  }
  const noteStrings = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  /**
   * Render the Agenda view. Shows upcoming events (concerts) and lets the user
   * add new ones. An event consists of a title, date and time, location and
   * optional notes.
   */
  function renderAgenda() {
    const app = document.getElementById('app');
    app.innerHTML = `
      <section id="agenda-view">
        <h2>Agenda des concerts</h2>
        <div id="events-container"></div>
        <button id="add-event-btn" class="button-primary">Ajouter un événement</button>
        <div id="event-form-container" style="display:none;">
          <h3 id="event-form-title">Ajouter un événement</h3>
          <form id="event-form">
            <div class="form-group">
              <label for="event-title">Titre</label>
              <input type="text" id="event-title" required />
            </div>
            <div class="form-group">
              <label for="event-date">Date</label>
              <input type="date" id="event-date" required />
            </div>
            <div class="form-group">
              <label for="event-time">Heure</label>
              <input type="time" id="event-time" required />
            </div>
            <div class="form-group">
              <label for="event-location">Lieu</label>
              <input type="text" id="event-location" />
            </div>
            <div class="form-group">
              <label for="event-notes">Notes</label>
              <textarea id="event-notes" rows="3"></textarea>
            </div>
            <div class="button-group">
              <button type="submit" class="button-primary">Enregistrer</button>
              <button type="button" id="cancel-event" class="button-primary">Annuler</button>
            </div>
          </form>
        </div>
      </section>
    `;
    populateEventsList();
    document.getElementById('add-event-btn').addEventListener('click', () => {
      showEventForm();
    });
    document.getElementById('cancel-event').addEventListener('click', () => {
      hideEventForm();
    });
    document.getElementById('event-form').addEventListener('submit', e => {
      e.preventDefault();
      saveEventFromForm();
    });
  }

  // Populate events list sorted by date ascending.
  function populateEventsList() {
    const container = document.getElementById('events-container');
    if (!container) return;
    if (state.events.length === 0) {
      container.innerHTML = '<p>Aucun événement à venir.</p>';
      return;
    }
    const sorted = state.events.slice().sort((a, b) => {
      const dateA = (a.date || '') + ' ' + (a.time || '');
      const dateB = (b.date || '') + ' ' + (b.time || '');
      return dateA.localeCompare(dateB);
    });
    container.innerHTML = '';
    sorted.forEach(ev => {
      const div = document.createElement('div');
      div.className = 'list-item';
      const dt = ev.date ? new Date(ev.date + 'T' + (ev.time || '00:00')).toLocaleString('fr-CH') : '';
      div.innerHTML = `
        <div style="flex:1;">
          <strong>${ev.title}</strong><br />
          <small>${dt}</small><br />
          <small>${ev.location || ''}</small><br />
          <small>${ev.notes || ''}</small>
        </div>
        <div class="button-group">
          <button class="button-primary delete-event-btn" data-id="${ev.id}">Supprimer</button>
        </div>
      `;
      container.appendChild(div);
    });
    container.querySelectorAll('.delete-event-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-id');
        deleteEvent(id);
      });
    });
  }

  // Show event form.
  function showEventForm(event) {
    const container = document.getElementById('event-form-container');
    const titleEl = document.getElementById('event-form-title');
    if (event) {
      currentEdit = { type: 'event', id: event.id };
      titleEl.textContent = 'Modifier l\'événement';
      document.getElementById('event-title').value = event.title;
      document.getElementById('event-date').value = event.date;
      document.getElementById('event-time').value = event.time;
      document.getElementById('event-location').value = event.location || '';
      document.getElementById('event-notes').value = event.notes || '';
    } else {
      currentEdit = { type: 'event', id: null };
      titleEl.textContent = 'Ajouter un événement';
      document.getElementById('event-title').value = '';
      document.getElementById('event-date').value = '';
      document.getElementById('event-time').value = '';
      document.getElementById('event-location').value = '';
      document.getElementById('event-notes').value = '';
    }
    container.style.display = 'block';
    container.scrollIntoView({ behavior: 'smooth' });
  }

  // Hide event form.
  function hideEventForm() {
    const container = document.getElementById('event-form-container');
    if (container) container.style.display = 'none';
    currentEdit = { type: null, id: null };
  }

  // Save or update event from form.
  function saveEventFromForm() {
    const title = document.getElementById('event-title').value.trim();
    const date = document.getElementById('event-date').value;
    const time = document.getElementById('event-time').value;
    const location = document.getElementById('event-location').value.trim();
    const notes = document.getElementById('event-notes').value.trim();
    if (!title || !date) {
      alert('Le titre et la date sont requis.');
      return;
    }
    if (currentEdit.type === 'event' && currentEdit.id) {
      const idx = state.events.findIndex(ev => ev.id === currentEdit.id);
      if (idx !== -1) {
        state.events[idx] = {
          id: currentEdit.id,
          title,
          date,
          time,
          location,
          notes
        };
      }
    } else {
      state.events.push({
        id: generateID(),
        title,
        date,
        time,
        location,
        notes
      });
    }
    saveState();
    hideEventForm();
    populateEventsList();
  }

  // Delete an event.
  function deleteEvent(id) {
    if (confirm('Supprimer cet événement ?')) {
      state.events = state.events.filter(ev => ev.id !== id);
      saveState();
      populateEventsList();
    }
  }

  // Initialise the application once the DOM is ready.
  function init() {
    loadState();
    // Register service worker if available.
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('service-worker.js').catch(err => {
        console.warn('Service worker registration failed', err);
      });
    }
    // Attach navigation listeners.
    document.querySelectorAll('nav button').forEach(btn => {
      btn.addEventListener('click', () => {
        const view = btn.getAttribute('data-view');
        setView(view);
      });
    });
    // Render the default view.
    setView('repertoire');
  }
  document.addEventListener('DOMContentLoaded', init);
})();