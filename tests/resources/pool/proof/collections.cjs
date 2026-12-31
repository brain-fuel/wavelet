// Structural checks for the web lowering, followed by SMT checks on its
// collection operations. No generated module is evaluated by this checker.
const assert = require('node:assert/strict')
const {readFileSync} = require('node:fs')
const {spawnSync} = require('node:child_process')
const {parse} = require('acorn')
const src = readFileSync(process.argv[2], 'utf8')
const ast = parse(src, {ecmaVersion: 2022, sourceType: 'module'})
const defs = new Map()
function key(m) {
    assert(m.type === 'MemberExpression' && m.object.name === 'M' &&
        m.computed && m.property.type === 'Literal')
    return m.property.value
}
for (const stmt of ast.body) {
    const e = stmt.expression
    if (e?.type !== 'AssignmentExpression' || e.left.object?.name !== 'M') continue
    const k = key(e.left)
    assert(!defs.has(k) && e.operator === '=' &&
        e.right.type === 'ArrowFunctionExpression' && !e.right.async)
    defs.set(k, e.right)
}
const fn = name => defs.get('ResourcePool.' + name)
const code = node => src.slice(node.start, node.end)
// These exact lowerings justify store/select and immutable append. A
// different lowering must be reviewed before applying the same model.
for (const name of ['Stamps','Claims']) {
    assert.equal(code(fn(name + '_put')), '(xs,k,v)=>new Map(xs).set(k,v)')
    assert.equal(code(fn(name + '_empty')), '()=>new Map()')
}
assert.equal(code(fn('Requests_empty')), '()=>Object.freeze([])')
assert.equal(code(fn('Requests_len')), 'xs=>BigInt(xs.length)')
assert.equal(code(fn('Requests_get')),
    '(xs,i)=>{if(i<0n||i>=xs.length)throw Error("vector index out of range");return xs[i]}')
const push = code(fn('Requests_push'))
const append = push === '(xs,v)=>Object.freeze([...xs,v])'
assert(append || push === '(xs,v)=>Object.freeze([v,...xs])', 'unsupported vector push')

// Extract the call trees from actual local definitions. In particular,
// verify which key gets updated and which array gets passed to recursion.
function tree(n) {
    if (n.type === 'Identifier') return n.name
    if (n.type === 'Literal') return String(n.value)
    if (n.type === 'UnaryExpression') return [n.operator,tree(n.argument)]
    if (n.type === 'BinaryExpression') return [n.operator,tree(n.left),tree(n.right)]
    if (n.type === 'ConditionalExpression')
        return ['if',tree(n.test),tree(n.consequent),tree(n.alternate)]
    assert.equal(n.type,'CallExpression')
    const args = n.arguments
    if (n.callee.name === 'applyWavelet') {
        assert.equal(args.length,2)
        assert.equal(args[1].type,'ArrayExpression')
        const name = key(args[0])
        if (name === 'ResourcePool.Claim') {
            assert.equal(code(fn('Claim')), '(...xs)=>Object.freeze([0,...xs])')
            assert.equal(args[1].elements.length,3)
        } else assert.equal(defs.get(name).params.length,args[1].elements.length)
        return [name.replace(/^ResourcePool\./,''),...args[1].elements.map(tree)]
    }
    assert(['BigInt','word'].includes(n.callee.name) && args.length === 1)
    return [n.callee.name,tree(args[0])]
}
function local(name, variable = '$result') {
    const body = fn(name).body.body
    const found = body.filter(s => s.kind === 'const' &&
        s.declarations.length === 1 && s.declarations[0].id.name === variable)
    assert.equal(found.length,1, name + ' ' + variable)
    assert.equal(body.at(-1).type,'ReturnStatement')
    assert.equal(body.at(-1).argument.name,'$result')
    return found[0].declarations[0].init
}
function match(name, variable, expected) {
    assert.deepEqual(tree(local(name,variable)),expected,name + ' ' + variable)
}
const zero = ['BigInt','0']
const start = ['without','v_xs','v_id',zero,['Requests_empty']]
match('changed','v_updated',
    ['Stamps_put',['State_stamps','v_s'],['slotOf','v_t'],'v_value'])
match('quarantine','v_xs',
    ['Stamps_put',['State_stamps','v_s'],['slotOf','v_ticket'],
        ['PoolProtocol.retirementStamp']])
match('delegate','v_claims',
    ['Claims_put',['Queue_claims','v_q'],['slotOf','v_t'],
        ['Claim',['generation','v_t'],'v_deadline',zero]])
match('observeDeadline','v_next',
    ['Claims_put','v_claims','v_slot',['with_Claim_observed','v_current','v_at']])
match('cancel','v_kept',start)
match('handoff','v_rest',start)
match('handoff','$result',['assign',['event','v_s','v_id','v_rest'],'v_slot'])
match('without','$result',['if',['===','v_i',['Requests_len','v_xs']],
    'v_kept',['copyNext','v_xs','v_id','v_i','v_kept']])
match('copyNext','v_v',['Requests_get','v_xs','v_i'])
match('copyNext','$result',['without','v_xs','v_id',['word',['+','v_i','1']],'v_next'])
assert.equal(fn('copyNext').body.body.length,4)
assert.equal(fn('without').body.body.length,2)
const branch = tree(local('copyNext','v_next'))
assert.deepEqual(branch.slice(0,2),
    ['if',['!',['PoolProtocol.keepWaiting','v_v','v_id']]])
function pushes(value) {
    if (value === 'v_kept') return 'false'
    assert.deepEqual(value,['Requests_push','v_kept','v_v'])
    return 'true'
}
const keep = defs.get('PoolProtocol.keepWaiting')
assert.deepEqual(tree(keep.body.body[0].declarations[0].init),
    ['!==','v_candidate','v_withdrawn'])
const head = tree(local('handoff','v_id'))
assert.deepEqual(head.slice(0,2),['Requests_get','v_xs'])
function index(t) {
    if (t === '1') return '1'
    if (t[0] === 'BigInt' && t[1] === '0') return '0'
    if (t[0] === 'word') return index(t[1])
    if (t[0] === 'Requests_len' && t[1] === 'v_xs') return 'n'
    assert(t[0] === '-' && t.length === 3, 'unsupported head index')
    return '(- ' + index(t[1]) + ' ' + index(t[2]) + ')'
}

// Abstract map payloads as integers. The frame property uses equality
// only. For vectors n is input length, i is the scanned prefix length,
// d is the unique occurrence of the removed id (-1 for no occurrence).
const header = `
(set-logic QF_AUFLIA)
(set-option :timeout 5000)
(declare-const xs (Array Int Int))
(declare-const kept (Array Int Int))
${['n','i','d','id','j','key','value'].map(x => '(declare-const '+x+' Int)').join('\n')}
(assert (<= 0 n 256))
(assert (or (= d (- 1)) (and (>= d 0) (< d n))))
(define-fun size ((end Int)) Int (- end (ite (and (>= d 0) (< d end)) 1 0)))
(define-fun original ((k Int)) Int (+ k (ite (and (>= d 0) (>= k d)) 1 0)))
(define-fun m () Int (size i))
(define-fun keep () Bool
  (ite (= (select xs i) id) ${pushes(branch[2])} ${pushes(branch[3])}))
(define-fun outlen () Int (+ m (ite keep 1 0)))
(define-fun output () Int
  (ite keep ${append ? '(select (store kept m (select xs i)) j)' :
    '(ite (= j 0) (select xs i) (select kept (- j 1)))'} (select kept j)))
`
function prove(name, premise, goal) {
    const script = header + `(assert ${premise})
(check-sat)
(assert (not ${goal}))
(check-sat)\n`
    const r = spawnSync('z3',['-in','-smt2'],{input:script,encoding:'utf8',timeout:7000})
    assert(!r.error && r.status === 0 && !r.stderr, r.stderr + r.stdout)
    if (r.stdout.trim() === 'sat\nsat') throw Error('counterexample: '+name)
    assert.equal(r.stdout.trim(),'sat\nunsat',name)
    console.log('verified '+name)
}
prove('selected map key is updated','true',
    '(= (select (store xs key value) key) value)')
prove('other slots retain their payload','(distinct key j)',
    '(= (select (store xs key value) j) (select xs j))')
prove('empty filter prefix','(= i 0)','(= m 0)')
const step = '(and (<= 0 i) (< i n) (= (= (select xs i) id) (= i d)))'
prove('filter length and termination',step,
    '(and (<= 0 m i) (= outlen (size (+ i 1))) (<= (+ i 1) 256) (< (- n (+ i 1)) (- n i)))')
// Prove the exact index of an arbitrary surviving element. Earlier
// positions use the induction hypothesis. Appending uses the new cell.
prove('stable filter order',
    `(and ${step} (<= 0 j) (< j (size (+ i 1)))
        (=> (< j m) (= (select kept j) (select xs (original j)))))`,
    '(and (<= 0 (original j) i) (distinct (original j) d) (= output (select xs (original j))))')
prove('handoff chooses the head','(> n 0)',`(= ${index(head[2])} 0)`)
prove('a surviving waiter advances one place',
    '(and (= d 0) (> j 0) (< j n))',
    '(and (= (size n) (- n 1)) (= (original (- j 1)) j) (< (- j 1) j))')
