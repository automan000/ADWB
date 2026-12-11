# ADWB progress and open issues

| Work | Evidence | State |
| --- | --- | --- |
| Development environment | Dot Cloud: Node 24.22.3, npm 11.21.3, Git 2.56.1; official dsh 0.2.2-rc.5 installed separately | Complete |
| CLI and Tango transport | Loopback tests, normal and --jitless: accepted/rejected RSA challenge, legacy/v2 Shell, fixed file read, deadline, endpoint and operation restrictions | Complete |
| Official Harness plugin | Standard headless Agent dispatch with loopback model fixture and mock adbd; returns parsed Android SDK 34 | Complete for cloud mock |
| Official PC Web profile | Standard dsh web on Linux served the UI HTML, accepted a Web session prompt and returned SDK 34 from the actual plugin via Mock adbd | Complete for Web service and plugin; browser rendering not verified |
| Native DSH bundle | Prebuilt entry and Cordis manifest; official dsh plugin add from packed tarball, no install scripts, then installed Web plugin returned SDK 34 | Complete on DSH 0.2.2-rc.5 and 0.2.3-alpha.3 / Linux; DSHM install and activation confirmed |
| Third-party notices | Lockfile inventory, runtime licenses and verbatim Tango ADB notice | Complete for this snapshot |
| GitHub / npm publication | Public GitHub repository and Git-based DSH installer; no npm publication | Git installation available |
| First-run DSH configuration | Built-in defaults, DSH Configure form, explicit target approval, no JSON or environment variable; settings RPC and approved loopback diagnostic tested | PC Web tested; DSHM configuration page confirmed as visible |
| LAN device picker | Owner-triggered mDNS discovery; manual selection and separate authorization. Automated synthetic advertisements and official DSH route checks. | PC implementation; home-network, HarmonyOS and vehicle tests deferred |
| HarmonyOS DSHM | Owner confirmed Git install, activation, and nested Configure entry on DSH core 0.2.3-alpha.3 | Device discovery and successful diagnostic not yet verified |
| BYD head unit | Verify legacy RSA TCP vs TLS pairing, one approved property read, and clean close while parked | Requires real device |
| Extended diagnostics | Review permissions, output and safety for additional typed operations separately | Outside first snapshot |

## Next acceptance gate

Repeat the one-property check on DSHM using a mock if available, then on the already authorized, parked head unit. If it uses Android wireless TLS, stop at unsupported mode; neither the mock nor the cloud jitless check proves mobile compatibility.
