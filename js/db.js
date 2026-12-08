const DB_NAME = 'bldtrainer';
const DB_VERSION = 3;

let db = null;

async function initDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            db = request.result;
            resolve(db);
        };

        request.onupgradeneeded = (e) => {
            const database = e.target.result;

            if (!database.objectStoreNames.contains('algorithms')) {
                const algStore = database.createObjectStore('algorithms', { keyPath: 'id' });
                algStore.createIndex('pieceType', 'pieceType', { unique: false });
                algStore.createIndex('buffer', 'buffer', { unique: false });
                algStore.createIndex('pieceBuffer', ['pieceType', 'buffer'], { unique: false });
            }

            if (!database.objectStoreNames.contains('memo')) {
                database.createObjectStore('memo', { keyPath: 'key' });
            }

            // Scrambler: ułożenia i sesje
            if (!database.objectStoreNames.contains('scrSolves')) {
                const s = database.createObjectStore('scrSolves', { keyPath: 'id', autoIncrement: true });
                s.createIndex('variant', 'variant', { unique: false });
            }
            if (!database.objectStoreNames.contains('scrSessions')) {
                const s = database.createObjectStore('scrSessions', { keyPath: 'id', autoIncrement: true });
                s.createIndex('variant', 'variant', { unique: false });
            }
        };
    });
}

async function getAllAlgorithms() {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('algorithms', 'readonly');
        const store = tx.objectStore('algorithms');
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function getAlgorithmsByPieceAndBuffer(pieceType, buffer) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('algorithms', 'readonly');
        const store = tx.objectStore('algorithms');
        const index = store.index('pieceBuffer');
        const request = index.getAll([pieceType, buffer]);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function getBuffersForPiece(pieceType) {
    const all = await getAllAlgorithms();
    const buffers = new Set();
    all.forEach(alg => {
        if (alg.pieceType === pieceType) {
            buffers.add(alg.buffer);
        }
    });
    return Array.from(buffers).sort();
}

async function saveAlgorithm(alg) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('algorithms', 'readwrite');
        const store = tx.objectStore('algorithms');
        const request = store.put(alg);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function saveAlgorithms(algs) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('algorithms', 'readwrite');
        const store = tx.objectStore('algorithms');

        let pending = algs.length;
        if (pending === 0) {
            resolve();
            return;
        }

        algs.forEach(newAlg => {
            const getReq = store.get(newAlg.id);
            getReq.onsuccess = () => {
                const existing = getReq.result;
                const importedResults = newAlg.algorithms[0]?.results || [];
                if (existing) {
                    const existingResults = existing.algorithms[0]?.results || [];
                    if (importedResults.length > 0) {
                        newAlg.algorithms[0].results = importedResults;
                    } else {
                        newAlg.algorithms[0].results = existingResults;
                    }
                    if (existing.difficult) newAlg.difficult = true;
                    // Starsze rekordy nie mają lastTrainedAt — najlepsze przybliżenie to updatedAt
                    const lastTrainedAt = newAlg.lastTrainedAt ?? existing.lastTrainedAt ?? existing.updatedAt;
                    if (lastTrainedAt) newAlg.lastTrainedAt = lastTrainedAt;
                }
                store.put(newAlg);
                pending--;
                if (pending === 0) tx.commit?.();
            };
        });

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

async function updateResults(id, results) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('algorithms', 'readwrite');
        const store = tx.objectStore('algorithms');
        const getRequest = store.get(id);

        getRequest.onsuccess = () => {
            const alg = getRequest.result;
            if (alg) {
                alg.algorithms[0].results = results;
                alg.updatedAt = Date.now();
                const putRequest = store.put(alg);
                putRequest.onsuccess = () => resolve();
                putRequest.onerror = () => reject(putRequest.error);
            } else {
                reject(new Error('Algorithm not found'));
            }
        };
        getRequest.onerror = () => reject(getRequest.error);
    });
}

async function appendResult(id, result) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('algorithms', 'readwrite');
        const store = tx.objectStore('algorithms');
        const getRequest = store.get(id);

        getRequest.onsuccess = () => {
            const alg = getRequest.result;
            if (alg) {
                alg.algorithms[0].results.push(result);
                alg.updatedAt = Date.now();
                alg.lastTrainedAt = alg.updatedAt;
                const putRequest = store.put(alg);
                putRequest.onsuccess = () => resolve();
                putRequest.onerror = () => reject(putRequest.error);
            } else {
                reject(new Error('Algorithm not found'));
            }
        };
        getRequest.onerror = () => reject(getRequest.error);
    });
}

async function clearAllData() {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['algorithms', 'memo'], 'readwrite');
        tx.objectStore('algorithms').clear();
        tx.objectStore('memo').clear();
        tx.oncomplete = () => {
            memoMap.clear();
            resolve();
        };
        tx.onerror = () => reject(tx.error);
    });
}

async function setDifficult(id, difficult) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('algorithms', 'readwrite');
        const store = tx.objectStore('algorithms');
        const getRequest = store.get(id);

        getRequest.onsuccess = () => {
            const alg = getRequest.result;
            if (alg) {
                alg.difficult = difficult;
                alg.updatedAt = Date.now();
                const putRequest = store.put(alg);
                putRequest.onsuccess = () => resolve();
                putRequest.onerror = () => reject(putRequest.error);
            } else {
                reject(new Error('Algorithm not found'));
            }
        };
        getRequest.onerror = () => reject(getRequest.error);
    });
}

async function getAlgorithmById(id) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('algorithms', 'readonly');
        const store = tx.objectStore('algorithms');
        const request = store.get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function updateAlgorithmText(id, newAlgText) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('algorithms', 'readwrite');
        const store = tx.objectStore('algorithms');
        const getRequest = store.get(id);

        getRequest.onsuccess = () => {
            const alg = getRequest.result;
            if (alg) {
                alg.algorithms[0].alg = newAlgText;
                alg.updatedAt = Date.now();
                const putRequest = store.put(alg);
                putRequest.onsuccess = () => resolve();
                putRequest.onerror = () => reject(putRequest.error);
            } else {
                reject(new Error('Algorithm not found'));
            }
        };
        getRequest.onerror = () => reject(getRequest.error);
    });
}

// Memo: słownik letter pair -> wyraz, wspólny dla wszystkich typów i buforów.
// Parity używa klucza LP + 'Z' (np. A -> AZ).
const memoMap = new Map();

function memoKey(lp, isParity) {
    if (!lp) return '';
    const key = lp.trim().toUpperCase();
    return isParity ? `${key}Z` : key;
}

function getMemo(lp, isParity) {
    return memoMap.get(memoKey(lp, isParity)) || '';
}

async function loadMemo() {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('memo', 'readonly');
        const request = tx.objectStore('memo').getAll();
        request.onsuccess = () => {
            memoMap.clear();
            request.result.forEach(m => memoMap.set(m.key, m.word));
            resolve(memoMap);
        };
        request.onerror = () => reject(request.error);
    });
}

async function saveMemos(entries) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('memo', 'readwrite');
        const store = tx.objectStore('memo');
        entries.forEach(m => store.put(m));
        tx.oncomplete = () => {
            entries.forEach(m => memoMap.set(m.key, m.word));
            resolve();
        };
        tx.onerror = () => reject(tx.error);
    });
}

async function setMemo(key, word) {
    if (!key) return;
    return new Promise((resolve, reject) => {
        const tx = db.transaction('memo', 'readwrite');
        const store = tx.objectStore('memo');
        if (word) store.put({ key, word });
        else store.delete(key);
        tx.oncomplete = () => {
            if (word) memoMap.set(key, word);
            else memoMap.delete(key);
            resolve();
        };
        tx.onerror = () => reject(tx.error);
    });
}


// ---------- Scrambler: ułożenia {id, variant, time, scramble, date, sessionId, pair} i sesje {id, variant, name, created, lastUsed, auto} ----------
function scrReq(request) {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

function addScrSolve(solve) {
    return scrReq(db.transaction('scrSolves', 'readwrite').objectStore('scrSolves').add(solve));
}

async function getScrSolves(variant) {
    const list = await scrReq(db.transaction('scrSolves', 'readonly').objectStore('scrSolves').index('variant').getAll(variant));
    return list.sort((a, b) => a.date - b.date);
}

function putScrSolve(solve) {
    return scrReq(db.transaction('scrSolves', 'readwrite').objectStore('scrSolves').put(solve));
}

function deleteScrSolve(id) {
    return scrReq(db.transaction('scrSolves', 'readwrite').objectStore('scrSolves').delete(id));
}

async function getScrSessions(variant) {
    const list = await scrReq(db.transaction('scrSessions', 'readonly').objectStore('scrSessions').index('variant').getAll(variant));
    return list.sort((a, b) => a.created - b.created);
}

function getScrSession(id) {
    return scrReq(db.transaction('scrSessions', 'readonly').objectStore('scrSessions').get(id));
}

function addScrSession(session) {
    return scrReq(db.transaction('scrSessions', 'readwrite').objectStore('scrSessions').add(session));
}

function putScrSession(session) {
    return scrReq(db.transaction('scrSessions', 'readwrite').objectStore('scrSessions').put(session));
}

function deleteScrSessionWithSolves(sessionId, solveIds) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['scrSessions', 'scrSolves'], 'readwrite');
        tx.objectStore('scrSessions').delete(sessionId);
        solveIds.forEach(id => tx.objectStore('scrSolves').delete(id));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

function mergeScrSessions(targetId, name, otherIds, solves) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['scrSessions', 'scrSolves'], 'readwrite');
        const sessions = tx.objectStore('scrSessions');
        const req = sessions.get(targetId);
        req.onsuccess = () => {
            sessions.put({ ...req.result, name, auto: false });
            otherIds.forEach(id => sessions.delete(id));
        };
        const store = tx.objectStore('scrSolves');
        solves.filter(s => otherIds.includes(s.sessionId)).forEach(s => store.put({ ...s, sessionId: targetId }));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}
