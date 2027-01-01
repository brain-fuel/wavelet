// Same Acorn translation, range checks and solver checks as PoolProtocol.
// n is the gate phase, g the assigned generation, i the observed one.
// a and b identify openings. candidate and withdrawn are event codes.
module.exports = function notificationProof({prove,f}) {
    const phase = '(and (<= 0 n 4) (> g 0))'
    const pending = `(and ${phase} (< n 3))`
    const matched = '(and (= a b) (= g i))'
    const current = `(and ${pending} ${matched})`
    const next = () => f('advance','n','(= a b)','g','i','candidate')
    const sends = () => f('deliver','n',next())
    const clean = () => f('clean',next())
    prove('notification initial state and codes','true',() =>
        `(and (= ${f('initial')} 0) (= ${f('acknowledge')} 1)
            (= ${f('failure')} 2) (= ${f('joined')} 3))`)
    prove('notification phase stays bounded',phase,() =>
        `(and (<= 0 ${next()} 4) (= ${clean()} (= ${next()} 3)))`)
    prove('foreign or stale notice is inert',`(and ${phase} (not ${matched}))`,
        () => `(and (= ${next()} n) (not ${sends()}))`)
    prove('acknowledgement waits for join',`(and ${current} (< n 2) (= candidate 1))`,
        () => `(and (= ${next()} 1) (not ${sends()}))`)
    prove('missing or failed acknowledgement latches',
        `(and ${current} (distinct candidate 3) (or (= n 2) (distinct candidate 1)))`,
        () => `(and (= ${next()} 2) (not ${sends()}))`)
    prove('only a matching join completes a pending worker',pending,
        () => `(= ${sends()} (and ${matched} (= candidate 3)))`)
    prove('reuse requires acknowledgement before join',`(and ${current} (= candidate 3))`,
        () => `(and ${sends()} (= ${next()} (ite (= n 1) 3 4)))`)
    prove('joined worker ignores every later notice',`(and ${phase} (>= n 3))`,
        () => `(and (= ${next()} n) (not ${sends()}))`)
    // A subsequent notice can have any origin, generation and event code.
    prove('no double delivery across adjacent notifications',phase,() => {
        const again = f('advance',next(),'replay','g','cut','withdrawn')
        return `(not (and ${sends()} ${f('deliver',next(),again)}))`
    })
}
