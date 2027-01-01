// Translate dispatcher wrappers to immutable records. The caller has already
// checked the scan, filter, map writes and the recognized vector lowering.
const assert = require('node:assert/strict')
const {spawnSync} = require('node:child_process')

module.exports = function frames({defs, fn, tree, code}) {
    const records = {
        Key: 'label:Int scope:Int',
        Proof: 'pool:Key slot:Int generation:Int',
        Claim: 'generation:Int deadline:Int observed:Int',
        Queue: 'limit:Int latest:Int current:Int pending:Requests claims:Claims',
        Report: 'status:String held:Int stopped:Bool ticket:Ticket',
        State: 'id:Key capacity:Int retired:Int stamps:Stamps queue:Queue last:Report',
        Dispatch: 'status:String id:Int waiting:Int held:Int stopped:Bool ticket:Ticket'
    }
    const terms = new Map()
    const apply = (op, ...args) => '(' + [op,...args].join(' ') + ')'
    const max = '9223372036854775807'
    const word = x => `(<= (- 9223372036854775808) ${x} ${max})`
    let header = `
    (set-option :timeout 5000)
    (define-sort Stamps () (Array Int Int))
    (declare-datatype Requests ((vec (size Int) (items Stamps))))
    (define-fun empty () Requests (vec 0 ((as const Stamps) 0)))
    (define-fun append ((xs Requests) (v Int)) Requests
      (vec (+ (size xs) 1) (store (items xs) (size xs) v)))
    (declare-fun removeId (Requests Int) Requests)
    `
    // Recover the actual getter and immutable setter offsets. A bad index
    // of a compatible type is translated, so Z3 can refute the post-state.
    for (const [type, description] of Object.entries(records)) {
        const fields = description.split(' ').map(t => type + '_' + t)
        const names = fields.map(t => t.split(':')[0])
        const constructor = 'mk' + type
        // Proof is reserved by Z3.
        const sort = type === 'Proof' ? 'Ticket' : type
        const missing = type === 'Claim' ? '(missing)' : ''
        header += `(declare-datatype ${sort} ((${constructor} ${fields.map(
            f => '(' + f.replace(':',' ') + ')').join(' ')})${missing}))\n`
        if (type === 'Claim') header += '(define-sort Claims () (Array Int Claim))\n'
        terms.set(type, (...args) => apply(constructor,...args))
        for (const key of names) {
            const getter = /^x=>x\[(\d+)\]$/.exec(code(fn(key)))
            assert(getter && names[getter[1]-1],key)
            terms.set(key, x => apply(names[getter[1]-1],x))
            const set = 'with_' + key
            if (!fn(set)) continue
            const setter = /^\(x,v\)=>\{const y=x\.slice\(\);y\[(\d+)\]=v;return Object\.freeze\(y\)\}$/.exec(code(fn(set)))
            assert(setter && names[setter[1]-1],set)
            terms.set(set, (x,v) => apply(constructor,...names.map(
                (field,i) => i + 1 === Number(setter[1]) ? v : apply(field,x))))
        }
    }
    header += `
    (declare-const pool Key)
    (declare-const stamps Stamps)
    (declare-const claims Claims)
    (declare-const stop Bool)
    (declare-const task Bool)
    (declare-const noTime Bool)
    (declare-const retire Bool)
    (declare-const pending Requests)
    (declare-const prior Report)
    (declare-const receipt Ticket)
    ${['cap','held','lost','limit','latest','current','id','slot','now'].map(
        k => `(declare-const ${k} Int) (assert ${word(k)})`).join('\n')}
    (define-fun n () Int (size pending))
    (define-fun g () Int (Proof_generation receipt))
    (define-fun gen () Int (select stamps slot))
    (define-fun head () Int (select (items pending) 0))
    (define-fun blank () Ticket (mkProof (mkKey 0 0) (- 1) 0))
    (define-fun assigned () Bool (and (distinct (select claims slot) missing)
        (= (Claim_generation (select claims slot)) g)))
    (define-fun valid () Bool (and (= pool (Proof_pool receipt))
        (<= 0 slot) (< slot cap) (> g 0) (= g gen)))
    (assert (and (<= 1 cap 256) (<= 0 held) (<= 0 lost)
        (<= (+ held lost) cap) (<= 0 n limit 256) (>= latest 0)
        (=> (> n 0) (= (+ held lost) cap)) (=> stop (= n 0))
        (=> (= lost cap) stop) (= slot (Proof_slot receipt))
        (=> (and task noTime) (= now (- 1)))
        (=> valid (> held 0)) ${word('g')} (<= (- ${max}) gen ${max})))
    `
    assert.equal(code(fn('Claims_has')),'(xs,k)=>xs.has(k)')
    assert.equal(code(fn('Claims_get')),
        '(xs,k)=>{if(!xs.has(k))throw Error("missing key");return xs.get(k)}')
    assert.equal(code(fn('seal').body.body[0].declarations[0].init),
        'M["ResourcePool.unlock"].bind(null,v_s)')
    for (const name of ['unlock','unlockTask','reveal']) {
        const f = fn(name)
        assert.equal(f.params.length,2)
        assert.equal(f.body.body.length,2)
        assert.equal(code(f.body.body[0]), 'const $result=' + f.params[0].name + ';')
        assert.equal(code(f.body.body[1]),'return $result;')
    }
    assert.deepEqual(fn('seal').params.map(p => p.name),['v_s'])
    assert.equal(fn('seal').body.body[0].declarations[0].id.name,'$result')
    assert.equal(fn('seal').body.body.length,2)
    assert.equal(code(fn('seal').body.body[1]),'return $result;')
    // Owner and receipt are represented by their resumed values. A stamp
    // map uses zero for absent keys. A filter starts with an empty prefix.
    // The scan summary returns an arbitrary selected reusable slot.
    for (const [name, term] of Object.entries({
        seal: s => s, reveal: t => t, Replay: () => '0',
        samePool: (a,b) => apply('=',a,b),
        stamp: (s,i) => apply('select',apply('State_stamps',s),i),
        available: () => 'slot', without: (v,id) => apply('removeId',v,id),
        Stamps_empty: () => '((as const Stamps) 0)',
        Claims_empty: () => '((as const Claims) missing)',
        Requests_empty: () => 'empty', Requests_len: v => apply('size',v),
        Requests_push: (v,id) => apply('append',v,id),
        Claims_has: (a,i) => apply('distinct',apply('select',a,i),'missing'),
        Claims_put: (a,i,v) => apply('store',a,i,v),
        Stamps_put: (a,i,v) => apply('store',a,i,v)
    })) terms.set(name,term)

    const operators = new Map(Object.entries({
        '===':'=', '!==':'distinct', '!':'not', '>':'>', '<':'<', '>=':'>=',
        '<=':'<=', '-':'-', '+':'+'
    }))
    // Bind each expression once to avoid copying the state at every read.
    let bindings, checks, callbacks, resumes
    // A reference to a closure transfers the value. Only a direct call
    // contributes a resume, and only when its branch is reached.
    function countUses(name, expected) {
        const count = resumes[name].reduce(
            (n,p) => apply('+',n,apply('ite',p,'1','0')), '0')
        checks.push(apply('=',count,expected))
        resumes[name] = []
    }
    function bind(value) {
        const id = 'x' + bindings.length
        bindings.push(`(let ((${id} ${value})) `)
        return id
    }
    function translate(t, env, path) {
        if (typeof t === 'string') {
            if (/^(true|false|[0-9]+)$/.test(t)) return t
            assert(env.has(t),t)
            return env.get(t)
        }
        const [op,...args] = t
        if (op === 'v_owner' || op === 'v_task') {
            resumes[op].push(path)
            assert(env.has(op))
            assert.deepEqual(args,[['Resume']])
            return env.get(op)
        }
        if (op === 'BigInt') return args[0]
        if (op === 'label') {
            assert(/^[A-Za-z]+$/.test(args[0]))
            return JSON.stringify(args[0])
        }
        const sub = (t,guard = path) => translate(t,env,guard)
        if (op === 'if' || op === '&&' || op === '||') {
            const c = sub(args[0])
            const yes = op === '||' ? 'true' : sub(args[1],apply('and',path,c))
            const no = op === '&&' ? 'false' : sub(args.at(-1),apply('and',path,apply('not',c)))
            return bind(apply('ite',c,yes,no))
        }
        const a = args.map(t => sub(t))
        const obligate = goal => checks.push(apply('=>',path,goal))
        // At a callback boundary verify both arguments. The worker observes
        // the assigned task and the next owner. A listener receives the very
        // same state plus its public report. No callback code is executed.
        if (op === 'callback') {
            callbacks.push(env.get('v_next'))
            checks.push(path)
            if (env.get('v_next') === 'worker') {
                obligate(apply('=',a[1],'(Report_ticket prior)'))
                return a[0]
            }
            assert.equal(env.get('v_next'),'listener')
            obligate(apply('=',a[0],env.get('v_owner')))
            return a[1]
        }
        if (op === 'word') {
            obligate(word(a[0]))
            return a[0]
        }
        if (op === 'Claims_get') {
            const value = bind(apply('select',...a))
            obligate(apply('distinct',value,'missing'))
            return value
        }
        if (op === 'Requests_get') {
            obligate(`(and (<= 0 ${a[1]}) (< ${a[1]} (size ${a[0]})))`)
            return bind(apply('select',apply('items',a[0]),a[1]))
        }
        if (operators.has(op)) return bind(apply(operators.get(op),...a))
        if (terms.has(op)) return bind(terms.get(op)(...a))
        return invoke(op,a,path)
    }
    function invoke(name,args,path = 'true') {
        const f = name.startsWith('PoolProtocol.') ? defs.get(name) : fn(name)
        assert(f && f.params.length === args.length,name)
        const env = new Map(f.params.map((p,i) => {
            assert.equal(p.type,'Identifier')
            return [p.name,args[i]]
        }))
        const body = f.body.body
        assert.equal(code(body.at(-1)),'return $result;')
        for (const s of body.slice(0,-1)) {
            if (s.type === 'IfStatement') {
                assert(!s.alternate && s.consequent.type === 'ThrowStatement')
                checks.push(apply('=>',path,apply('not',translate(tree(s.test),env,path))))
            } else {
                assert(s.kind === 'const' && s.declarations.length === 1,name)
                const decl = s.declarations[0]
                assert.equal(decl.id.type,'Identifier')
                env.set(decl.id.name,translate(tree(decl.init),env,path))
            }
        }
        assert(env.has('$result'))
        return env.get('$result')
    }

    // Every expected record spells out exactly what changes. Equality
    // includes all remaining scalar fields, both maps and the queue.
    function state({retired='lost', map='stamps', high='latest', request='current',
            xs='pending', evidence='claims', status='(Report_status prior)',
            count='held', stopped='stop', ticket='(Report_ticket prior)'} = {}) {
        const queue = apply('mkQueue','limit',high,request,xs,evidence)
        const report = apply('mkReport',status,count,stopped,ticket)
        return apply('mkState','pool','cap',retired,map,queue,report)
    }
    // Resolve via public entry points. The clockless complete operation
    // supplies -1 to completeAt. Include both ways to supply that time.
    function resolvePublicly() {
        const done = [state(),'receipt','(not retire)']
        const implicit = '(and task noTime)'
        const absent = invoke('complete',done,implicit)
        const explicit = invoke('completeAt',[...done,'now'],'(and task (not noTime))')
        const lease = invoke('settle',[state(),'receipt','retire'],'(not task)')
        return bind(apply('ite','task',apply('ite','noTime',absent,explicit),lease))
    }
    function prove(name,premise,entry,args,changes) {
        bindings = []
        checks = []
        callbacks = []
        resumes = {v_owner:[],v_task:[]}
        const actual = entry === 'resolve' ? resolvePublicly() :
            invoke(entry,entry === 'initial' ? args : [state(),...args])
        countUses('v_owner',entry === 'initial' ? '0' : '1')
        countUses('v_task',entry === 'resolve' ? '(ite task 1 0)' : '0')
        const expected = state({ticket:'blank',...changes})
        const view = invoke('inspectQueue',[actual,'listener'])
        countUses('v_owner','1')
        countUses('v_task','0')
        assert.deepEqual(callbacks,args.includes('worker') ?
            ['worker','listener'] : ['listener'],name + ' callback count')
        const publicFields = ['status','id','waiting','held','stopped','ticket']
        const observed = apply('mkDispatch',...publicFields.map(
            field => terms.get('Dispatch_'+field)(view)))
        const report = apply('State_last',expected)
        const queue = apply('State_queue',expected)
        const wanted = apply('mkDispatch',apply('Report_status',report),
            apply('Queue_current',queue),apply('size',apply('Queue_pending',queue)),
            ...['held','stopped','ticket'].map(k => apply('Report_'+k,report)))
        const goal = apply('and',...checks,apply('=',actual,expected),apply('=',view,wanted),
            apply('=',observed,wanted))
        const input = header + `(assert ${premise})
    (check-sat)
    (assert (not ${bindings.join('')}${goal}${')'.repeat(bindings.length)}))
    (check-sat)\n`
        const r = spawnSync('z3',['-in','-smt2'],{input, encoding:'utf8', timeout:7000})
        assert(!r.error && r.status === 0 && !r.stderr, String(r.error ?? r.stderr) + r.stdout)
        if (r.stdout.trim() === 'sat\nsat') throw Error('counterexample: '+name)
        assert.equal(r.stdout.trim(),'sat\nunsat',name+' inconsistent, unknown or incomplete')
        console.log('verified '+name)
    }
    prove('initial dispatcher','true','initial',['pool','cap','limit'],{
        retired:'0',map:'((as const Stamps) 0)',high:'0',request:'0',xs:'empty',
        evidence:'((as const Claims) missing)',status:'"ready"',count:'0',stopped:'false'
    })
    function arrival(label,condition,changes = {}) {
        prove('submit '+label,condition,'submit',['id'],
            {status:JSON.stringify(label),request:'id',...changes})
    }
    arrival('closed','stop')
    arrival('invalid','(and (not stop) (<= id latest))')
    const fresh = '(and (not stop) (> id latest))'
    const full = '(= (+ held lost) cap)'
    arrival('full',`(and ${fresh} ${full} (= n limit))`,{high:'id'})
    arrival('queued',`(and ${fresh} ${full} (< n limit))`,
        {high:'id',xs:'(append pending id)'})
    arrival('granted',`(and ${fresh} (not ${full}) (<= 0 slot) (< slot cap)
        (< (- ${max}) gen 1))`,{
        high:'id',map:'(store stamps slot (- 1 gen))',count:'(+ held 1)',
        ticket:'(mkProof pool slot (- 1 gen))'
    })
    const kept = '(removeId pending id)'
    prove('cancel absent',`(= ${kept} pending)`,'cancel',['id'],
        {request:'id',status:'"absent"'})
    prove('cancel present',`(and (> n 0) (= (size ${kept}) (- n 1)))`,'cancel',['id'],
        {request:'id',status:'"cancelled"',xs:kept})
    for (const [label,premise] of [['closed','(= held 0)'],['draining','(> held 0)']]) {
        prove('stop '+label,premise,'stopQueue',[],{request:'0',xs:'empty',
            stopped:'true',status:JSON.stringify(label)})
    }
    const delegated = '(and valid (= (Report_status prior) "granted") (= (Report_ticket prior) receipt))'
    for (const [entry,time,condition,args] of [
        ['claimTask','0',delegated,['worker']],
        ['claimUntil','now',`(and ${delegated} (> now 0))`,['now','worker']]
    ]) {
        prove(entry+' assignment',condition,entry,args,{status:'"assigned"',
            evidence:`(store claims slot (mkClaim g ${time} 0))`})
    }
    const refusal = `(ite (distinct pool (Proof_pool receipt)) "wrongPool"
        (ite (or (< slot 0) (>= slot cap) (<= g 0)) "invalid"
        (ite (= gen (- g)) "returnedAlready" "stale")))`
    // Give every refusal its own satisfiable premise. A single invalid
    // receipt case could quietly lose stale or duplicate coverage.
    const inspect = ['receipt','now']
    for (const reason of ['wrongPool','invalid','returnedAlready','stale']) {
        const status = JSON.stringify(reason)
        const premise = `(and (not valid) (= ${refusal} ${status}))`
        prove('completion refused '+reason,premise,'resolve',[],{request:'0',status})
        prove('deadline refused '+reason,premise,'checkDeadline',inspect,{status})
    }
    prove('completion wrong assignment','(and valid (distinct assigned task))',
        'resolve',[],{request:'0',status:'"assigned"'})
    const deadline = '(Claim_deadline (select claims slot))'
    const observed = '(Claim_observed (select claims slot))'
    const expired = `(or (>= ${observed} ${deadline}) (>= now ${deadline}) (< now ${observed}))`
    const done = '(and valid (= assigned task))'
    const lost = `(or retire (= g ${max}) (and task (> ${deadline} 0) ${expired}))`
    prove('completion returned',`(and ${done} (not ${lost}) (= n 0))`,
        'resolve',[],{map:'(store stamps slot (- g))',request:'0',
            count:'(- held 1)',status:'"returned"',ticket:'receipt'})
    const rest = '(removeId pending head)'
    prove('completion handoff',`(and ${done} (not ${lost}) (> n 0)
        (= (size ${rest}) (- n 1)))`,'resolve',[],{
        map:'(store stamps slot (+ g 1))',request:'head',xs:rest,
        status:'"granted"',ticket:'(mkProof pool slot (+ g 1))'})
    const retired = {retired:'(+ lost 1)',map:`(store stamps slot (- ${max}))`,
        request:'0',count:'(- held 1)',status:'"retired"'}
    prove('completion retired',`(and ${done} ${lost} (< (+ lost 1) cap))`,
        'resolve',[],retired)
    prove('completion exhausted',`(and ${done} ${lost} (= (+ lost 1) cap))`,
        'resolve',[],{...retired,xs:'empty',stopped:'true'})

    prove('deadline unassigned','(and valid (not assigned))',
        'checkDeadline',inspect,{status:'"unassigned"'})
    prove('deadline untimed',`(and valid assigned (= ${deadline} 0))`,
        'checkDeadline',inspect,{status:'"untimed"'})
    for (const [label,when,time] of [['expired',expired,deadline],
        ['pending',`(not ${expired})`,'now']]) {
        prove('deadline '+label,`(and valid assigned (> ${deadline} 0) ${when})`,
            'checkDeadline',inspect,{status:JSON.stringify(label),
                evidence:`(store claims slot (mkClaim g ${deadline} ${time}))`})
    }
}
