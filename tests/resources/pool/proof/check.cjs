// Trusted fragment: generated direct scalar functions, no execution of input JS.
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {spawnSync} = require('node:child_process')
const {parse} = require('acorn')
const tree = parse(readFileSync(process.argv[2], 'utf8'), {
    ecmaVersion: 2022, sourceType: 'module'
})
const notifications = process.argv[3] === '--notifications'
const defs = new Map()
function reference(node) {
    assert(node.type === 'MemberExpression' && node.computed &&
        node.object.name === 'M' && node.property.type === 'Literal')
    const namespace = notifications ? /^DeliveryGate\.(\w+)$/ : /^PoolProtocol\.(\w+)$/
    const match = namespace.exec(node.property.value)
    assert(match, 'foreign function')
    return match[1]
}
const contracts = {
    admissionDecision: 1, handoffDecision: 1, remaining: 1, nextStamp: 2, nextHeld: 1,
    nextRetired: 1, retiredCount: 1
}
for (const stmt of tree.body) {
    const e = stmt.expression
    if (e?.type !== 'AssignmentExpression' || e.left.object?.name !== 'M') continue
    const key = reference(e.left)
    const fn = e.right
    assert(!defs.has(key) && e.operator === '=' &&
        fn.type === 'ArrowFunctionExpression' && !fn.async)
    const body = fn.body.body
    assert.equal(body.length, 2 + (contracts[key] ?? 0), key + ' contract count')
    const result = body.at(-2)
    assert(result.type === 'VariableDeclaration' && result.kind === 'const' &&
        result.declarations.length === 1 && result.declarations[0].id.name === '$result')
    assert(body.at(-1).type === 'ReturnStatement' && body.at(-1).argument.name === '$result')
    defs.set(key, fn)
}

const operators = new Map(Object.entries({
    '===': '=', '!==': 'distinct', '<': '<', '>': '>', '<=': '<=', '>=': '>=',
    '&&': 'and', '||': 'or', '+': '+', '-': '-'
}))
// A separate condition records every checked operation. Branches guard
// their own obligations. Function contracts must hold at each call.
const checks = []
const used = new Set()
const active = new Set()
const max = '9223372036854775807'
const inRange = x => '(<= (- 9223372036854775808) ' + x + ' ' + max + ')'
function translate(node, env, path) {
    const sub = (child, condition = path) => translate(child, env, condition)
    const args = node.arguments
    switch (node.type) {
        case 'Identifier':
            assert(env.has(node.name), node.name)
            return env.get(node.name)
        case 'Literal':
            assert(typeof node.value === 'boolean' || typeof node.value === 'bigint')
            return String(node.value)
        case 'UnaryExpression':
            assert(['!', '-'].includes(node.operator))
            return '(' + (node.operator === '!' ? 'not' : '-') + ' ' + sub(node.argument) + ')'
        case 'LogicalExpression':
        case 'BinaryExpression': {
            const op = operators.get(node.operator)
            assert(op, 'unsupported operator ' + node.operator)
            const a = sub(node.left)
            const guard = op === 'and' ? '(and ' + path + ' ' + a + ')' :
                op === 'or' ? '(and ' + path + ' (not ' + a + '))' : path
            return '(' + op + ' ' + a + ' ' + sub(node.right, guard) + ')'
        }
        case 'ConditionalExpression': {
            const c = sub(node.test)
            const a = sub(node.consequent, '(and ' + path + ' ' + c + ')')
            const b = sub(node.alternate, '(and ' + path + ' (not ' + c + '))')
            return '(ite ' + c + ' ' + a + ' ' + b + ')'
        }
        case 'CallExpression':
            assert(node.callee.type === 'Identifier')
            if (node.callee.name === 'BigInt') {
                assert(args.length === 1 && args[0].type === 'Literal' &&
                    typeof args[0].value === 'string' && /^\d+$/.test(args[0].value))
                return args[0].value
            }
            if (node.callee.name === 'word') {
                assert.equal(args.length, 1)
                const value = sub(args[0])
                checks.push('(=> ' + path + ' ' + inRange(value) + ')')
                return value
            }
            assert(node.callee.name === 'applyWavelet' && args.length === 2 &&
                args[1].type === 'ArrayExpression')
            return call(reference(args[0]), args[1].elements.map(x => sub(x)), path)
        default: throw Error('unsupported expression ' + node.type)
    }
}
function call(name, args, path = 'true') {
    const fn = defs.get(name)
    assert(fn && !active.has(name) && fn.params.length === args.length, name)
    active.add(name)
    used.add(name)
    const env = new Map(fn.params.map((p, i) => {
        assert.equal(p.type, 'Identifier')
        return [p.name, args[i]]
    }))
    const body = fn.body.body
    for (const guard of body.slice(0, -2)) {
        assert(guard.type === 'IfStatement' && !guard.alternate &&
            guard.consequent.type === 'ThrowStatement')
        checks.push('(=> ' + path + ' (not ' + translate(guard.test, env, path) + '))')
    }
    const result = translate(body.at(-2).declarations[0].init, env, path)
    active.delete(name)
    return result
}

// c = capacity, h = held, r = retired, i = slot, n = stamp, g = receipt.
// The most-negative signed word cannot arise by retiring a generation.
const header = `
(set-logic QF_UFLIA)
(set-option :timeout 5000)
(declare-sort Identity 0)
(declare-const a Identity)
(declare-const b Identity)
(declare-const stopped Bool)
(declare-const replay Bool)
(declare-const returning Bool)
(declare-const retire Bool)
(declare-const clean Bool)
(declare-const assigned Bool)
(declare-const task Bool)
(declare-const waiting Int)
(assert ${inRange('waiting')})
${['c','h','r','i','n','g','ph','pr','pos','cut','limit','candidate','withdrawn','latest','deadline','observed','now','later'].map(k => '(declare-const ' + k + ' Int)\n(assert ' + inRange(k) + ')').join('\n')}
(assert (and (>= h 0) (>= r 0) (<= (+ h r) c)))
(assert (>= n (- ${max})))
`
function solve(script) {
    const result = spawnSync('z3', ['-in','-smt2'], {
        input: header + script, encoding: 'utf8', timeout: 7000
    })
    assert(!result.error && result.status === 0 && !result.stderr,
        String(result.error ?? result.stderr) + result.stdout)
    return result.stdout.trim()
}
function prove(name, assumptions, goal) {
    assert(assumptions && typeof assumptions === 'string')
    checks.length = 0
    const condition = goal()
    const premise = '(assert ' + assumptions + ')\n'
    const negation = '(assert (not (and ' + [...checks, condition].join(' ') + ')))\n'
    const script = premise + '(check-sat)\n' + negation + '(check-sat)\n'
    const answers = solve(script)
    if (answers === 'sat\nsat') {
        const model = solve(script + '(get-value (c h r i n g ph pr pos cut limit waiting stopped replay returning a b candidate withdrawn latest deadline observed now later))\n')
        assert(model.startsWith('sat\nsat\n(('))
        console.error('counterexample: ' + name + ' ' + model.slice(8).replace(/\s+/g,' '))
        process.exit(1)
    }
    assert.equal(answers, 'sat\nunsat', name + ' inconsistent, unknown or incomplete')
    console.log('verified ' + name)
}

const f = (name, ...args) => call(name, args)
if (notifications) {
    require('./gate.cjs')({prove,f})
    assert.deepEqual(used, new Set(defs.keys()), 'unverified notification function')
    return
}
const valid = '(<= 0 i (- c 1))'
const request = () => f('checkoutDecision','c','h','r','stopped','i','n')
const receipt = (other, mode) => f('receiptDecision', f('sameIdentity','a',other),
    'c','i','n','g',mode)
const unchanged = (d, status) => `(and (= ${d} ${f(status)})
    (= ${f('nextStamp','n',d)} n) (= ${f('nextHeld','h',d)} h)
    (= ${f('nextRetired','r',d,'g')} r))`
const tags = ['granted','returned','live','closed','draining','invalidSlot',
    'busy','exhausted','wrongPool','returnedAlready','stale','enqueue','queueFull']
prove('distinct outcomes','true',() => '(distinct ' + tags.map(t => f(t)).join(' ') + ')')
prove('remaining capacity','true',() => {
    const free = f('remaining','c','h','r','stopped')
    return `(and (<= 0 ${free} c) (= ${free} (ite stopped 0 (- c h r))))`
})
prove('grant and increment',`(and ${valid} (not stopped) (< (+ h r) c) (< (- ${max}) n 1))`,() => {
    const d = request()
    const next = f('nextStamp','n',d)
    const held = f('nextHeld','h',d)
    const retired = f('nextRetired','r',d,next)
    return `(and (= ${d} ${f('granted')}) (= ${next} (- 1 n)) (<= 1 ${next} ${max})
        (= ${held} (+ 1 h)) (= ${retired} r) (<= (+ ${held} ${retired}) c))`
})
prove('full',`(and ${valid} (not stopped) (= (+ h r) c) (> n (- ${max})))`,() => unchanged(request(),'busy'))
prove('busy',`(and ${valid} (not stopped) (> n 0) (> h 0))`,() => unchanged(request(),'busy'))
prove('exhausted',`(and ${valid} (not stopped) (= n (- ${max})) (> r 0))`,() => unchanged(request(),'exhausted'))
prove('invalid slot',`(and (not stopped) (not ${valid}))`,() => unchanged(request(),'invalidSlot'))
prove('shutdown','stopped',() => unchanged(request(),'closed'))
prove('foreign','(distinct a b)',() => unchanged(receipt('b','returning'),'wrongPool'))
prove('stale',`(and ${valid} (> h 0) (< 0 g n))`,() => unchanged(receipt('a','returning'),'stale'))
prove('invalid receipt',`(or (not ${valid}) (<= g 0))`,() => unchanged(receipt('a','returning'),'invalidSlot'))
prove('other mismatches',`(and ${valid} (> g 0) (distinct g n) (distinct (- g) n))`,() =>
    unchanged(receipt('a','returning'),'stale'))
prove('duplicate',`(and ${valid} (> g 0) (= n (- g)))`,() => unchanged(receipt('a','returning'),'returnedAlready'))
const holder = `(and ${valid} (> h 0) (= n g) (> g 0))`
prove('probe',holder,() => unchanged(receipt('a','false'),'live'))
prove('return and retirement',holder,() => {
    const d = receipt('a','true')
    const h = f('nextHeld','h',d)
    const r = f('nextRetired','r',d,'g')
    return `(and (= ${d} ${f('returned')}) (= ${f('nextStamp','n',d)} (- n))
        (= ${h} (- h 1)) (>= ${h} 0) (<= (+ ${h} ${r}) c)
        (= ${r} (ite (= g ${max}) (+ r 1) r)))`
})
prove('drain','true',() => `(and
    (= ${f('shutdownDecision','h')} (ite (= h 0) ${f('closed')} ${f('draining')}))
    (= ${f('mayFinish','h','replay')} (or replay (= h 0))))`)
const handoff = () => f('handoffDecision','n','retire','stopped','waiting')
const queue = `(and ${holder} (>= waiting 0))`
prove('handoff eligibility',queue, () =>
    `(= ${handoff()} (ite (or retire (= n ${max})) ${f('exhausted')}
        (ite (or stopped (= waiting 0)) ${f('returned')} ${f('granted')})))`)
prove('atomic return and reissue',
    `(and ${queue} (not retire) (< n ${max}) (not stopped) (> waiting 0))`, () => {
    const release = receipt('a','true')
    const give = handoff()
    const stamp = f('nextStamp',f('nextStamp','n',release),give)
    const held = f('nextHeld',f('nextHeld','h',release),give)
    const old = f('receiptDecision','true','c','i',stamp,'g','true')
    return `(and (= ${give} ${f('granted')}) (= ${held} h)
      (= ${stamp} (+ n 1)) (= ${old} ${f('stale')}))`
})
// The representation invariant splits out one arbitrary slot. A step
// changes only that slot, so the counts for all other slots must be
// identical before and after. This avoids enumerating pool capacities.
const heldAt = n => `(ite (> ${n} 0) 1 0)`
const retiredAt = n => `(ite (= ${n} (- ${max})) 1 0)`
const elsewhere = (n, h, r) => [
    `(- ${h} ${heldAt(n)})`, `(- ${r} ${retiredAt(n)})`
]
function invariant(n, h, r) {
    const [otherHeld, otherRetired] = elsewhere(n,h,r)
    return `(and (<= 0 ${otherHeld}) (<= 0 ${otherRetired})
        (< (+ ${otherHeld} ${otherRetired}) c)
        (<= (- ${max}) ${n} ${max}) (<= 0 ${h}) (<= 0 ${r})
        (<= (+ ${h} ${r}) c))`
}
const before = invariant('n','h','r')
function preserves(n,h,r) {
    const [a,b] = elsewhere('n','h','r')
    const [x,y] = elsewhere(n,h,r)
    return `(and ${invariant(n,h,r)} (= ${a} ${x}) (= ${b} ${y}))`
}
prove('empty slot base','(> c 0)', () => invariant('0','0','0'))
prove('admission preserves slot counts',`(and ${valid} ${before})`, () => {
    const d = request()
    const n = f('nextStamp','n',d)
    return preserves(n, f('nextHeld','h',d), f('nextRetired','r',d,n))
})
const ready = `(and ${queue} ${before})`
const returnState = () => {
    const d = receipt('a','true')
    return [f('nextStamp','n',d), f('nextHeld','h',d),
        f('nextRetired','r',d,'n')]
}
prove('return preserves slot counts',ready,() => preserves(...returnState()))
prove('reissue preserves slot counts',
    `(and ${ready} (< n ${max}) (not retire) (not stopped) (> waiting 0))`, () => {
    const [stamp,held,retired] = returnState()
    const d = handoff()
    const n = f('nextStamp',stamp,d)
    return preserves(n,f('nextHeld',held,d),f('nextRetired',retired,d,n))
})
prove('quarantine preserves slot counts',
    `(and ${ready} (or retire (= n ${max})))`, () => {
    const [,h,r] = returnState()
    const n = f('retirementStamp')
    const count = f('retiredCount',r,'n')
    return `(and (= ${handoff()} ${f('exhausted')})
        (= ${count} (+ r 1)) ${preserves(n,h,count)})`
})
prove('only matching ownership completes','true', () => {
    const d = receipt('b','true')
    const may = f('canComplete',d,'assigned','task')
    return `(= ${may} (and (= a b) ${valid} (> g 0) (= n g) (= assigned task)))`
})
// Once an ID is withdrawn, the queue of remaining IDs excludes it
// and its high water mark dominates it. Test an arbitrary candidate
// rather than a fixed-length vector. Push and filter are the only ways
// to construct a nonempty queue in ResourcePool.
const removed = '(and (> withdrawn 0) (<= withdrawn latest))'
prove('withdrawal removes exactly the selected id', removed, () =>
    `(= ${f('keepWaiting','candidate','withdrawn')} (distinct candidate withdrawn))`)
prove('admission preserves withdrawal', removed, () => {
    const accept = f('freshRequest','latest','candidate')
    const high = `(ite ${accept} candidate latest)`
    return `(and (= ${accept} (> candidate latest)) (>= ${high} withdrawn)
        (=> ${accept} (distinct candidate withdrawn)))`
})
// A later waiter cannot lose its place to any newly admitted id.
// Project an ordered queue to its head and any one of its successors.
prove('handoff preserves a successor ahead of a new arrival',
    '(and (< 0 i candidate) (<= candidate latest) (> withdrawn latest))', () => {
    const old = f('keepWaiting','i','i')
    const survives = f('keepWaiting','candidate','i')
    const admit = f('freshRequest','latest','withdrawn')
    const repeated = f('freshRequest','withdrawn','i')
    return `(and (not ${old}) ${survives} ${admit} (not ${repeated})
        (< candidate withdrawn))`
})
const timed = '(and (> deadline 0) (<= 0 observed deadline))'
const sample = () => f('deadlineSample','deadline','observed','now')
const retireAt = (observed,now) => f('mustRetire','clean','deadline',observed,now)
prove('deadline sample is monotone and bounded',timed, () =>
    `(<= observed ${sample()} deadline)`)
prove('only clean on-time completion reuses the slot',timed, () =>
    `(= (not ${retireAt('observed','now')})
        (and clean (<= observed now) (< now deadline)))`)
prove('expiration survives every later observation',
    `(and ${timed} (or (< now observed) (>= now deadline)))`, () =>
    `(and (= ${sample()} deadline) ${retireAt(sample(),'later')})`)
prove('untimed cleanup still needs acknowledgement','true',() =>
    `(= ${f('mustRetire','clean','0','0','now')} (not clean))`)
// Queue induction. A nonempty waiting list implies saturation, including
// retired slots. Position is zero-based. A successful retirement costs
// one usable slot and a handoff removes exactly the head.
function shape(h,r,w,stop) {
    return `(and (<= 1 c 256) (<= 0 ${h}) (<= 0 ${r} c)
        (<= (+ ${h} ${r}) c) (<= 0 ${w} limit 256)
        (=> (= ${r} c) ${stop}) (=> ${stop} (= ${w} 0))
        (=> (> ${w} 0) (= (+ ${h} ${r}) c)))`
}
const state = shape('h','r','waiting','stopped')
const position = '(and (<= 0 pos) (< pos waiting))'
const rank = (pos,r) => `(+ ${pos} (- c ${r}))`
const bound = rank('pos','r')
prove('empty dispatcher base','(and (<= 1 c 256) (<= 0 limit 256))',
    () => shape('0','0','0','false'))
function admit() {
    const free = f('remaining','c','h','r','stopped')
    return f('admissionDecision',free,'waiting','limit')
}
prove('arrival preserves saturation and bounds',`(and ${state} (not stopped))`,() => {
    const code = admit()
    const held = f('nextHeld','h',code)
    const w = `(ite (= ${code} ${f('enqueue')}) (+ waiting 1) waiting)`
    return `(and ${shape(held,'r',w,'false')}
        (= (= ${code} ${f('granted')}) (< (+ h r) c))
        (= (= ${code} ${f('enqueue')}) (and (= (+ h r) c) (< waiting limit)))
        (= (= ${code} ${f('queueFull')}) (and (= (+ h r) c) (= waiting limit))))`
})
prove('a fresh arrival can only join behind an existing waiter',
    `(and ${state} ${position} (> candidate latest) (> latest 0))`,() => {
    const code = admit()
    return `(and ${f('freshRequest','latest','candidate')}
        (or (= ${code} ${f('queueFull')})
            (and (= ${code} ${f('enqueue')}) (< pos waiting) (< waiting limit)))
        (<= 1 ${bound} 511))`
})
// cut is -1 when absent or the unique index removed by stable filtering.
const cut = '(and (<= (- 1) cut) (< cut waiting))'
const filtered = '(ite (= cut (- 1)) waiting (- waiting 1))'
prove('cancellation preserves saturation',`(and ${state} ${cut})`,
    () => shape('h','r',filtered,'stopped'))
prove('cancellation cannot delay a surviving waiter',
    `(and ${state} ${position} ${cut} (distinct cut pos))`, () => {
    const after = '(ite (and (>= cut 0) (< cut pos)) (- pos 1) pos)'
    return `(and (<= 0 ${after}) (< ${after} ${filtered})
        (<= 1 ${rank(after,'r')} ${bound}))`
})
prove('shutdown clears all waiters',state,() => shape('h','r','0','true'))
function resolve() {
    const code = handoff()
    const grant = `(= ${code} ${f('granted')})`
    const lost = `(= ${code} ${f('exhausted')})`
    const [,held,retired] = returnState()
    const h2 = `(ite ${grant} ${f('nextHeld',held,f('granted'))} ${held})`
    const r2 = `(ite ${lost} ${f('retiredCount',retired,'n')} ${retired})`
    const stop = `(or stopped (and ${lost} (= ${r2} c)))`
    const w = `(ite ${stop} 0 (ite ${grant} (- waiting 1) waiting))`
    return {grant,lost,h2,r2,stop,w}
}
prove('completion preserves saturation and bounds',`(and ${state} ${ready})`,() => {
    const {h2,r2,w,stop} = resolve()
    return shape(h2,r2,w,stop)
})
prove('each valid completion grants, closes or reduces the waiter bound',
    `(and ${state} ${ready} ${position})`, () => {
    const {grant,lost,r2,stop,w} = resolve()
    const p = `(ite ${grant} (- pos 1) pos)`
    return `(and (xor ${grant} ${lost}) (<= 1 ${bound} 511)
        (or (and ${stop} (= ${w} 0) (= ${r2} c))
            (and ${grant} (= pos 0))
            (and (<= 0 ${p}) (< ${p} ${w}) (<= 1 ${rank(p,r2)})
                (= ${rank(p,r2)} (- ${bound} 1)))))`
})
// At scan index i every earlier slot was held or retired. ph and pr
// count these two classes in [0,i). The map prefix proofs justify
// extending the counts with the actual stamp read at this index.
const prefix = (i,ph,pr) => `(and (<= 0 ${ph} h) (<= 0 ${pr} r)
    (= ${i} (+ ${ph} ${pr})) (<= 0 ${i}) (< ${i} c))`
const startScan = `(and (<= 1 c 256) (not stopped) (< (+ h r) c))`
const scan = `(and ${startScan} ${prefix('i','ph','pr')}
    (<= (+ ph ${heldAt('n')}) h) (<= (+ pr ${retiredAt('n')}) r))`
const chosen = () => `(= ${request()} ${f('granted')})`
prove('free capacity starts an in-range scan',startScan,
    () => prefix('0','0','0'))
prove('scan selects exactly a reusable stamp',scan, () =>
    `(= ${chosen()} (and (> n (- ${max})) (<= n 0)))`)
prove('a skipped slot preserves the prefix and decreases the search bound',
    `(and ${scan} (or (> n 0) (= n (- ${max}))))`, () => {
        const j = '(+ i 1)'
        const next = prefix(j,`(+ ph ${heldAt('n')})`,`(+ pr ${retiredAt('n')})`)
        return `(and (not ${chosen()}) ${next} ${inRange(j)}
            (<= 0 (- (+ h r) ${j})) (< (- (+ h r) ${j}) (- (+ h r) i)))`
    })
prove('the scan must succeed by index held plus retired',
    `(and ${scan} (= i (+ h r)))`,chosen)
prove('the chosen slot can issue a fresh positive generation',
    `(and ${scan} (< (- ${max}) n) (<= n 0))`, () => {
        const value = f('nextStamp','n',request())
        return `(and ${chosen()} (= ${value} (- 1 n)) (<= 1 ${value} ${max}))`
    })
assert.deepEqual(used, new Set(defs.keys()), 'unverified function')
