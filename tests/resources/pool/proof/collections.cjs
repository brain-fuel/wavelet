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
    if (n.type === 'Literal') {
        assert(['boolean','bigint'].includes(typeof n.value))
        return String(n.value)
    }
    if (n.type === 'UnaryExpression') return [n.operator,tree(n.argument)]
    if (n.type === 'BinaryExpression' || n.type === 'LogicalExpression') return [n.operator,tree(n.left),tree(n.right)]
    if (n.type === 'ConditionalExpression')
        return ['if',tree(n.test),tree(n.consequent),tree(n.alternate)]
    assert.equal(n.type,'CallExpression')
    const args = n.arguments
    if (n.callee.type === 'MemberExpression') {
        if (n.callee.property.name === 'bind') {
            assert.equal(key(n.callee.object),'ResourcePool.unlockTask')
            assert.equal(args.length,2)
            assert.equal(code(args[0]),'null')
            return tree(args[1])
        }
        assert.equal(code(n.callee),'String.fromCodePoint')
        assert(args.every(a => a.type === 'Literal' && Number.isInteger(a.value)))
        return ['label', String.fromCodePoint(...args.map(a => a.value))]
    }
    if (n.callee.name === 'v_task') {
        assert.deepEqual(args.map(tree),[['Resume']])
        return 'v_task'
    }
    if (n.callee.name === 'v_owner') return ['v_owner',...args.map(tree)]
    if (n.callee.name === 'BigInt') {
        assert(args.length === 1 && args[0].type === 'Literal' &&
            typeof args[0].value === 'string' && /^\d+$/.test(args[0].value))
        return ['BigInt',args[0].value]
    }
    if (n.callee.name === 'applyWavelet') {
        assert.equal(args.length,2)
        assert.equal(args[1].type,'ArrayExpression')
        if (args[0].type === 'Identifier') {
            if (args[0].name === 'v_next') {
                assert.equal(args[1].elements.length,2)
                return ['callback',...args[1].elements.map(tree)]
            }
            assert.equal(args[0].name, 'v_t')
            assert.deepEqual(args[1].elements.map(tree), [['Resume']])
            return 'v_t'
        }
        const name = key(args[0])
        const arity = new Map([
            ['ResourcePool.Proof',3],['ResourcePool.Dispatch',6],
            ['ResourcePool.Key',2],['ResourcePool.Replay',0],
            ['ResourcePool.Claim',3],['ResourcePool.Queue',5],
            ['ResourcePool.Report',4],['ResourcePool.State',6],['ResourcePool.Resume',0]
        ])
        if (arity.has(name)) {
            assert.equal(code(defs.get(name)), '(...xs)=>Object.freeze([0,...xs])')
            assert.equal(args[1].elements.length,arity.get(name))
        } else if (name === 'ResourcePool.reveal') {
            assert.equal(args[1].elements.length,1)
        } else assert.equal(defs.get(name).params.length,args[1].elements.length)
        return [name.replace(/^ResourcePool\./,''),...args[1].elements.map(tree)]
    }
    assert(n.callee.name === 'word' && args.length === 1)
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
// Connect the scalar dispatch induction to the branches and operands
// in the web module. Reject changes to these shapes pending review.
const remaining = ['PoolProtocol.remaining',['State_capacity','v_s'],
    ['Report_held','v_r'],['State_retired','v_s'],['Report_stopped','v_r']]
const granted = ['PoolProtocol.granted']
const returned = ['PoolProtocol.returned']
const pending = ['pending','v_s']
const length = ['Requests_len','v_xs']
const capacity = ['State_capacity','v_s']
const resume = ['queued',['v_owner',['Resume']]]
const label = text => ['label',text]
match('event','v_q',['State_queue','v_s'])
match('event','$result',['with_State_queue','v_s',['Queue',
    ['Queue_limit','v_q'],['Queue_latest','v_q'],'v_id','v_xs',['Queue_claims','v_q']]])
match('submit','v_s',resume)
match('submit','v_next',['event','v_s','v_id',pending])
match('submit','$result',['if',['Report_stopped',['State_last','v_s']],
    ['note','v_next',label('closed')],
    ['if',['!',['PoolProtocol.freshRequest',['Queue_latest',['State_queue','v_s']],'v_id']],
        ['note','v_next',label('invalid')],['admit','v_next','v_id']]])
match('admit','v_q',['State_queue','v_s'])
match('admit','v_xs',pending)
match('admit','v_next',['with_State_queue','v_s',['with_Queue_latest','v_q','v_id']])
match('admit','v_r',['State_last','v_s'])
match('admit','v_free',remaining)
match('admit','v_code',['PoolProtocol.admissionDecision','v_free',length,['Queue_limit','v_q']])
match('admit','$result',['if',['===','v_code',granted],
    ['assign','v_next',['available','v_next',zero]],
    ['if',['===','v_code',['PoolProtocol.queueFull']],
        ['note','v_next',label('full')],
        ['note',['event','v_next','v_id',['Requests_push','v_xs','v_id']],label('queued')]]])
match('cancel','v_s',resume)
match('cancel','v_xs',pending)
match('cancel','$result',['note',['event','v_s','v_id','v_kept'],'v_status'])
match('stopped','v_next',['event','v_s',zero,['Requests_empty']])
match('stopped','$result',['seal',['with_State_last','v_next',
    ['Report','v_status','v_held','true',['blank']]]])
match('stopQueue','$result',['stopped','v_s',['if',['===','v_code',['PoolProtocol.draining']],
    label('draining'),label('closed')]])
match('give','v_n',['generation','v_t'])
match('give','v_xs',pending)
match('give','v_code',['PoolProtocol.handoffDecision','v_n','v_retire',
    ['Report_stopped',['State_last','v_s']],length])
match('give','v_released',['changed','v_s','v_t',returned,
    ['PoolProtocol.nextStamp','v_n',returned]])
match('give','$result',['if',['===','v_code',['PoolProtocol.exhausted']],
    ['quarantine','v_released','v_t'],['if',['===','v_code',granted],
        ['handoff','v_released',['slotOf','v_t'],'v_xs'],['seal','v_released']]])
match('quarantine','v_count',['PoolProtocol.retiredCount',['State_retired','v_s'],
    ['generation','v_ticket']])
match('quarantine','v_state',['with_State_retired',['with_State_stamps','v_s','v_xs'],'v_count'])
match('quarantine','$result',['if',['===','v_count',capacity],
    ['stopped','v_state',label('retired')],['note','v_state',label('retired')]])
match('changed','v_result',['Report','v_status',['PoolProtocol.nextHeld',
    ['Report_held','v_r'],'v_code'],['Report_stopped','v_r'],'v_t'])
match('changed','v_retired',['PoolProtocol.nextRetired',['State_retired','v_s'],
    'v_code',['generation','v_t']])
match('changed','$result',['State',['State_id','v_s'],capacity,'v_retired',
    'v_updated',['State_queue','v_s'],'v_result'])
match('assign','$result',['seal',['changed','v_s','v_ticket',granted,'v_value']])

// Constrain the map view and the recursive search used by admission.
// Reject changes in evaluation, layout or index order before applying
// the prefix argument. A missing stamp reads as zero.
assert.equal(code(fn('Stamps_has')),'(xs,k)=>xs.has(k)')
assert.equal(code(fn('Stamps_get')),
    '(xs,k)=>{if(!xs.has(k))throw Error("missing key");return xs.get(k)}')
for (const [field,index] of Object.entries({
    State_capacity:2, State_retired:3, State_stamps:4, State_last:6,
    Report_held:2, Report_stopped:3, Proof_slot:2, Proof_generation:3
})) assert.equal(code(fn(field)), 'x=>x['+index+']')
match('initial','$result',['seal',['State','v_id','v_capacity',zero,['Stamps_empty'],
    ['Queue','v_limit',zero,zero,['Requests_empty'],['Claims_empty']],
    ['Report',label('ready'),zero,'false',['blank']]]])
assert.equal(fn('stamp').body.body.length,3)
match('stamp','v_xs',['State_stamps','v_s'])
match('stamp','$result',['if',['Stamps_has','v_xs','v_slot'],
    ['Stamps_get','v_xs','v_slot'],zero])
const search = fn('available').body.body
assert.equal(search.length,5)
assert(search[0].type === 'IfStatement' && !search[0].alternate &&
    search[0].consequent.type === 'ThrowStatement')
assert.deepEqual(tree(search[0].test),['!',['&&',['>=','v_i',zero],['<','v_i',capacity]]])
match('available','v_r',['State_last','v_s'])
match('available','v_code',['PoolProtocol.checkoutDecision',...remaining.slice(1),
    'v_i',['stamp','v_s','v_i']])
match('available','$result',['if',['===','v_code',granted],'v_i',
    ['available','v_s',['word',['+','v_i','1']]]])
match('assign','v_value',['PoolProtocol.nextStamp',['stamp','v_s','v_slot'],granted])
match('assign','v_ticket',['issue',['State_id','v_s'],'v_slot','v_value'])
match('changed','v_r',['State_last','v_s'])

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

// The two sums below count held and retired stamps in the half-open
// prefix [0,i). The map defaults to zero. For an arbitrary replacement
// at key, prove the contribution delta by induction on prefix length.
// At i = n this gives the whole pool's count after each map update.
const inMap = '(and (<= 0 key) (< key n))'
const nextCell = '(select (store xs key value) i)'
function delta(weight, end) {
    return `(ite (< key ${end}) (- ${weight('value')} ${weight('(select xs key)')}) 0)`
}
const held = stamp => `(ite (> ${stamp} 0) 1 0)`
const retired = stamp => `(ite (= ${stamp} (- 9223372036854775807)) 1 0)`
prove('missing slots contribute no occupancy','true',
    `(and (= ${held('0')} 0) (= ${retired('0')} 0))`)
prove('stamp contributions are disjoint','true',
    `(<= 0 (+ ${held('value')} ${retired('value')}) 1)`)
for (const [label,weight] of [['held',held],['retired',retired]]) {
    const diff = `(- ${weight('value')} ${weight('(select xs key)')})`
    prove(label+' count change at empty and complete prefixes',inMap,
        `(and (= ${delta(weight,'0')} 0) (= ${delta(weight,'n')} ${diff}))`)
    prove(label+' count change extends across one more map entry',
        `(and ${inMap} (<= 0 i) (< i n))`,
        `(= (+ ${delta(weight,'i')} (- ${weight(nextCell)} ${weight('(select xs i)')}))
            ${delta(weight,'(+ i 1)')})`)
}

// Public completion paths must supply the checked resolver with
// the right task, cleanup indication and clock sample.
for (const [name, params, locals] of [
    ['settle', ['v_owner','v_t','v_retire'],0],
    ['complete',['v_owner','v_task','v_clean'],0],
    ['completeAt',['v_owner','v_task','v_clean','v_now'],1]
]) {
    assert.deepEqual(fn(name).params.map(p => p.name),params)
    assert.equal(fn(name).body.body.length,2 + locals)
}
const absentTime = ['word',['-',['BigInt','1']]]
match('settle','$result',['resolve','v_owner','v_t','v_retire','false',absentTime])
match('complete','$result',['completeAt','v_owner','v_task','v_clean',absentTime])
match('completeAt','v_proof','v_task')
match('completeAt','$result',['resolve','v_owner',['reveal','v_proof'],
    ['!','v_clean'],'true','v_now'])
require('./frames.cjs')({defs, fn, tree, code})
