# PS system 4 — simulation and test rules

## Original graph and chains

Apply global original valency ≤2 fixed / ≥3 free; manual original-node pin/unpin overrides the rule. Warn about unsupported components and all-original-fixed graphs. Every physical connected component needs an original support. Subdivide each structural source path into n segments (default n=8), share original endpoint particles, and keep every inserted particle free. Millimetres are converted to metres internally. No constraints to original cell bounds, no floor contact, bending, mesh restoration or fitted catenary are added.

For original path length L0, slack s and axial rigidity EA: segment rest length l0=s L0/n >0; segment k=EA/l0; physical segment mass=linear density×s L0/n. Half of each segment mass loads each endpoint. Thus total physical weight and series stiffness do not depend on subdivision count. Default density=.05 kg/m, gravity=(0,0,−9.81) m/s². Zero Rest Length is separately labelled experimental geometric relaxation; it is not the normal hanging model.

## Dynamic Relaxation

At each current segment, T=k max(0,l−l0). Apply equal/opposite tensile forces along it. At particle i, residual r_i=sum spring forces + physicalMass_i×gravity, with no damping in this calculation. Coupled 3D updates use dt=1/120 and artificial solver mass m*_i=max(1e−8, sum incident k×dt²/.8), separate from physical mass. Update v=(1−damping)v+dt r/m*, x=x+dt v. Kinetic damping zeros velocity at an observed kinetic-energy peak. Supports retain their exact initial coordinates and zero velocity. Worker batches are bounded for responsive rendering; physics does not depend on screen FPS.

General reference: Oasys GSA [Convergence and damping](https://docs.oasys-software.com/structural/gsa/references/gsrelaxconvergenceanddamping/). The implementation uses residual/dummy-mass updates and viscous/kinetic damping; it is not the previous PS2 energy minimizer.

## Acceptance

Equilibrium reached requires all conditions for **60 consecutive actual DR steps**:

- Maximum norm of undamped free-particle residual < editable absolute tolerance, default .001 N.
- Every free-particle speed <.0001 m/s (0.001 of a 100 mm cell per second).
- Coordinates finite; all components supported; maximum support drift ≤1e−12 m and zero support velocity.
- Norm of total downward load plus support reactions ≤.001×total applied weight.
- Overall moment imbalance ≤.001×total applied weight×model span, about the model reference origin.

Reactions equal negative undamped total force at fixed nodes, including their own self-weight. Global force and moment tests include all physical loads. Solver masses never produce physical weight. Report measured residual, absolute tolerance, load/reaction and moment errors, speed, anchor drift, cycles and passing count. At 300,000 steps without acceptance: Not converged. Unsupported and Unstable are separate statuses; invalid/unbounded updates stop safely. Heavy damping alone cannot pass force tests.

## Test Current Shape

Evaluate the existing displayed original/hanging positions using an independent force buffer; perform zero integrations and preserve velocities/steps/positions. Report residual, tolerance and overall balance pass/fail. It is a static test, not a 60-step motion certificate. Save original failure separately from later relaxed success. Changing tolerance changes acceptance and resets consecutive status without moving geometry.

## Flip and independent compression test

Keep the hanging export. Reflect all particle/support coordinates z'=2h−z about the displayed plane z=h. Initial label: Compression-form preview — unverified. The plane and source ghost are visual helpers only.

For each relaxed hanging segment, compute tension T_h=max(0,k(l_h−l0)). Construct a **different compression member**, with initial compression rest length l_c=l_h+T_h/k. Under the test geometry use compression magnitude C=k max(0,l_c−l) and equal/opposite forces directed away from each other. Apply intended downward physical self-weight (optionally multiplied by the visible load factor). This is an explicit mapped-prestrain axial force system, not tension-only cables under a renamed test. Reusing cable rest lengths would give no suitable compression and is tested to fail.

Recalculate undamped free residuals and all support reactions/global balances independently. A passed static result is labelled Compression force balance passed — axial preview only. It does not claim 60 dynamic steps, buckling stability, material strength, bending stiffness or verified shell behaviour. A different intended load can fail; report that instead of changing the geometry or concealing imbalance. Retain original, hanging and flipped exports separately with their law, prestrain and test provenance.


PS system 4 note: physics.mjs, equilibrium.mjs, ps-worker.mjs and form-tests.mjs remain byte-for-byte unchanged from PS system 3. New cube structural templates do not add forces or automatic supports. An isolated degree-3 cube needs explicit manual supports.
