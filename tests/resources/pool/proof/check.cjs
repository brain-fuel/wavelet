// Trusted fragment: generated direct scalar functions, no execution of input JS.
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {spawnSync} = require('node:child_process')
const {parse} = require('acorn')
const tree = parse(readFileSync(process.argv[2], 'utf8'), {
    ecmaVersion: 2022, sourceType: 'module'
})
const defs = new Map()
function reference(node) {
    assert(node.type === 'MemberExpression' && node.computed &&
        node.object.name === 'M' && node.property.type === 'Literal')
    const match = /^PoolProtocol\.(\w+)$/.exec(node.property.value)
    assert(match, 'foreign function')
    return match[1]
}
const contracts = {handoffDecision: 1, remaining: 1, nextStamp: 2, nextHeld: 1, nextRetired: 1}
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
(declare-const waiting Int)
(assert ${inRange('waiting')})
${['c','h','r','i','n','g'].map(k => '(declare-const ' + k + ' Int)\n(assert ' + inRange(k) + ')').join('\n')}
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
        const model = solve(script + '(get-value (c h r i n g stopped replay returning a b))\n')
        assert(model.startsWith('sat\nsat\n(('))
        console.error('counterexample: ' + name + ' ' + model.slice(8).replace(/\s+/g,' '))
        process.exit(1)
    }
    assert.equal(answers, 'sat\nunsat', name + ' inconsistent, unknown or incomplete')
    console.log('verified ' + name)
}

const f = (name, ...args) => call(name, args)
const valid = '(<= 0 i (- c 1))'
const request = () => f('checkoutDecision','c','h','r','stopped','i','n')
const receipt = (other, mode) => f('receiptDecision', f('sameIdentity','a',other),
    'c','i','n','g',mode)
const unchanged = (d, status) => `(and (= ${d} ${f(status)})
    (= ${f('nextStamp','n',d)} n) (= ${f('nextHeld','h',d)} h)
    (= ${f('nextRetired','r',d,'g')} r))`
const tags = ['granted','returned','live','closed','draining','invalidSlot',
    'busy','exhausted','wrongPool','returnedAlready','stale']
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
assert.deepEqual(used, new Set(defs.keys()), 'unverified function')
