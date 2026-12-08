// Scrambler BLD: losowy stan, w którym pierwsza para memo (rogi z UFR / krawędzie z UF) jest zadana.
// Trzymanie: żółty na górze (U), niebieski z przodu (F). Naklejki nazywane jak w imporcie: pierwsza litera = ściana naklejki.
const BldScrambler = (() => {
    // Kolejność elementów Kociemba/min2phase
    // Narożniki: URF UFL ULB UBR DFR DLF DBL DRB; krawędzie: UR UF UL UB DR DF DL DB FR FL BL BR
    const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
    const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
    const CORNER_COLOR = [['U', 'R', 'F'], ['U', 'F', 'L'], ['U', 'L', 'B'], ['U', 'B', 'R'], ['D', 'F', 'R'], ['D', 'L', 'F'], ['D', 'B', 'L'], ['D', 'R', 'B']];
    const EDGE_COLOR = [['U', 'R'], ['U', 'F'], ['U', 'L'], ['U', 'B'], ['D', 'R'], ['D', 'F'], ['D', 'L'], ['D', 'B'], ['F', 'R'], ['F', 'L'], ['B', 'L'], ['B', 'R']];

    const BUFFER = { corners: { piece: 0, face: 'U' }, edges: { piece: 1, face: 'U' } };   // UFR, UF
    const ORDER = ['U', 'D', 'F', 'B', 'R', 'L'];

    const rnd = n => Math.floor(Math.random() * n);
    const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

    // Nazwa naklejki w formacie importu: ściana naklejki + pozostałe ściany w kolejności U D F B R L
    function stickerName(face, pieceFaces) {
        const rest = pieceFaces.filter(f => f !== face).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
        return face + rest.join('');
    }

    function canonical(name) {
        if (!name) return name;
        const up = name.toUpperCase();
        return stickerName(up[0], up.split(''));
    }

    // Wszystkie naklejki danego typu: nazwa → {piece (pozycja domowa), face, facelet}
    function stickerTable(type) {
        const FACE = type === 'corners' ? CORNER_FACELET : EDGE_FACELET;
        const COLOR = type === 'corners' ? CORNER_COLOR : EDGE_COLOR;
        const map = new Map();
        COLOR.forEach((faces, piece) => faces.forEach((face, n) => {
            map.set(stickerName(face, faces), { piece, face, facelet: FACE[piece][n] });
        }));
        return map;
    }
    const STICKERS = { corners: stickerTable('corners'), edges: stickerTable('edges') };

    function parity(perm) {
        let p = 0;
        const seen = new Array(perm.length).fill(false);
        for (let i = 0; i < perm.length; i++) {
            if (seen[i]) continue;
            let j = i, len = 0;
            while (!seen[j]) { seen[j] = true; j = perm[j]; len++; }
            p += len - 1;
        }
        return p % 2;
    }

    function randomOrient(n, mod) {
        const o = Array.from({ length: n }, () => rnd(mod));
        const sum = o.slice(0, -1).reduce((a, b) => a + b, 0);
        o[n - 1] = (mod - (sum % mod)) % mod;
        return o;
    }

    function randomPieces(n, mod) {
        return { p: shuffle([...Array(n).keys()]), o: randomOrient(n, mod) };
    }

    function solvedPieces(n) {
        return { p: [...Array(n).keys()], o: new Array(n).fill(0) };
    }

    function toFacelets(c, e) {
        const f = new Array(54);
        'URFDLB'.split('').forEach((ch, i) => { f[i * 9 + 4] = ch; });
        for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) f[CORNER_FACELET[i][(n + c.o[i]) % 3]] = CORNER_COLOR[c.p[i]][n];
        for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) f[EDGE_FACELET[i][(n + e.o[i]) % 2]] = EDGE_COLOR[e.p[i]][n];
        return f.join('');
    }

    // Naklejka (nazwa) leżąca na danym facelecie
    function stickerAt(facelets, type, facelet) {
        const FACE = type === 'corners' ? CORNER_FACELET : EDGE_FACELET;
        const pos = FACE.findIndex(fs => fs.includes(facelet));
        const faces = FACE[pos].map(i => facelets[i]);
        return stickerName(facelets[facelet], faces);
    }

    // Pierwsza para memo z bufora: [t1, t2] albo null, gdy para nie powstaje prosto z bufora
    function firstPair(facelets, type) {
        const table = STICKERS[type];
        const buf = BUFFER[type];
        const bufFacelet = (type === 'corners' ? CORNER_FACELET : EDGE_FACELET)[buf.piece][0];
        const t1 = stickerAt(facelets, type, bufFacelet);
        const s1 = table.get(t1);
        if (s1.piece === buf.piece) return null;
        const t2 = stickerAt(facelets, type, s1.facelet);
        const s2 = table.get(t2);
        if (s2.piece === buf.piece || s2.piece === s1.piece) return null;
        return [t1, t2];
    }

    function matches(pair, want) {
        if (!pair) return false;
        if (want.mode === 'pair') return pair[0] === want.t1 && pair[1] === want.t2;
        const ok = s => want.stickers.includes(s);
        if (want.position === 1) return ok(pair[0]);
        if (want.position === 2) return ok(pair[1]);
        return ok(pair[0]) || ok(pair[1]);
    }

    // Czy para jest w ogóle możliwa jako pierwsza (nie bufor, różne elementy)
    function possiblePair(type, t1, t2) {
        const table = STICKERS[type];
        const a = table.get(canonical(t1)), b = table.get(canonical(t2));
        const buf = BUFFER[type].piece;
        return !!a && !!b && a.piece !== buf && b.piece !== buf && a.piece !== b.piece;
    }

    let ready = false;
    function init() { if (!ready) { min2phase.initFull(); ready = true; } }

    function invertSolution(sol) {
        return sol.trim().split(/\s+/).filter(Boolean).reverse()
            .map(m => (m.endsWith("'") ? m[0] : m.endsWith('2') ? m : `${m}'`)).join(' ');
    }

    const SOLVED = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';

    /**
     * variant: 'only' (tylko trenowany typ pomieszany) | 'full'
     * type: 'corners' | 'edges' — typ, którego pierwsza para jest zadana
     * want: {mode:'pair', t1, t2} | {mode:'letter', stickers:[...], position: 1|2|0}
     */
    function generate(variant, type, want, maxTries = 50000) {
        init();
        for (let i = 0; i < maxTries; i++) {
            let c, e;
            if (type === 'corners') {
                c = randomPieces(8, 3);
                e = variant === 'full' ? randomPieces(12, 2) : solvedPieces(12);
            } else {
                e = randomPieces(12, 2);
                c = variant === 'full' ? randomPieces(8, 3) : solvedPieces(8);
            }
            if (parity(c.p) !== parity(e.p)) {
                if (variant !== 'full') continue;   // przy drugim typie ułożonym parzystość musi wyjść sama
                const other = type === 'corners' ? e : c;   // poprawiamy parzystość na typie nietrenowanym
                [other.p[0], other.p[1]] = [other.p[1], other.p[0]];
            }
            const facelets = toFacelets(c, e);
            if (facelets === SOLVED) continue;
            const pair = firstPair(facelets, type);
            if (!matches(pair, want)) continue;
            const solution = min2phase.solve(facelets);
            if (/Error/i.test(solution)) continue;
            return { scramble: invertSolution(solution), facelets, pair, variant, type };
        }
        throw new Error('Nie udało się wylosować scrambla dla tego wyboru');
    }

    return { generate, firstPair, possiblePair, canonical, init, STICKERS };
})();

if (typeof module !== 'undefined') module.exports = BldScrambler;
