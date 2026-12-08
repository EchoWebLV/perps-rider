/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/raider.json`.
 */
export type Raider = {
  "address": "FwUNcUaRbYGiWasHa6DA3xQaQJfZWCgH7UhDeBvoJcBv",
  "metadata": {
    "name": "raider",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Created with Anchor"
  },
  "instructions": [
    {
      "name": "buyIn",
      "docs": [
        "Deposit real USDC: transfer `amount` from the owner's ATA into the vault,",
        "then credit the owner's play balance. Non-custodial: funds only ever move",
        "owner -> vault here, and back out via owner-only `withdraw`."
      ],
      "discriminator": [
        126,
        94,
        133,
        165,
        163,
        236,
        161,
        152
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "mint"
        },
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "ownerToken",
          "writable": true
        },
        {
          "name": "vaultAuthority",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "vaultToken",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "vaultAuthority"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "cancelPending",
      "docs": [
        "Unwind a request nobody filled within PENDING_TIMEOUT_SLOTS (crank and keeper both",
        "down). PERMISSIONLESS and price-free: a pending open refunds the stake and frees the",
        "house lock, a pending action leaves the position as it was."
      ],
      "discriminator": [
        74,
        87,
        109,
        242,
        64,
        192,
        151,
        71
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "priceUpdate"
        },
        {
          "name": "caller",
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "close",
      "docs": [
        "Request a cash-out of the open round (owner only). The crank settles it at the first",
        "price posted FILL_DELAY_SLOTS after this slot, never at a price visible now."
      ],
      "discriminator": [
        98,
        165,
        201,
        177,
        108,
        65,
        206,
        96
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "priceUpdate"
        },
        {
          "name": "playerAuthority",
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "commitAndUndelegate",
      "docs": [
        "Commit the final state of all three co-delegated PDAs (Player, House,",
        "Round) and undelegate them back to L1 atomically. After this lands, the",
        "settled balances are durable on devnet base layer and `withdraw` can pull",
        "real USDC against the player's restored on-L1 play balance."
      ],
      "discriminator": [
        9,
        108,
        132,
        87,
        184,
        76,
        98,
        84
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        },
        {
          "name": "magicContext",
          "writable": true,
          "address": "MagicContext1111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "crank",
      "docs": [
        "The instruction the ER validator runs every CRANK_INTERVAL_MS for the round `open`",
        "scheduled it for. Same step as `tick`, with NO signer (the validator executes it).",
        "It fails with StaleCrank once its round is gone (settled, unwound, or a newer round",
        "on this PDA), so the validator drops the task after 10 failed runs. It NO-OPs on a",
        "stale feed: a dropped crank would leave a live round to the keeper alone."
      ],
      "discriminator": [
        0,
        232,
        3,
        195,
        124,
        117,
        105,
        53
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "priceUpdate"
        }
      ],
      "args": [
        {
          "name": "roundId",
          "type": "i64"
        }
      ]
    },
    {
      "name": "delegateSession",
      "docs": [
        "Co-delegate Player + House + Round to the MagicBlock ER in one instruction.",
        "The validator is passed as the single remaining account (Task-2 proven)."
      ],
      "discriminator": [
        82,
        83,
        119,
        119,
        196,
        219,
        5,
        197
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "mint"
        },
        {
          "name": "bufferPlayer",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "player"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                221,
                247,
                238,
                84,
                62,
                131,
                22,
                31,
                24,
                105,
                72,
                163,
                222,
                221,
                233,
                24,
                127,
                6,
                253,
                187,
                206,
                187,
                171,
                216,
                186,
                215,
                104,
                147,
                253,
                73,
                57,
                13
              ]
            }
          }
        },
        {
          "name": "delegationRecordPlayer",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "player"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataPlayer",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "player"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "payer"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "bufferHouse",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "house"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                221,
                247,
                238,
                84,
                62,
                131,
                22,
                31,
                24,
                105,
                72,
                163,
                222,
                221,
                233,
                24,
                127,
                6,
                253,
                187,
                206,
                187,
                171,
                216,
                186,
                215,
                104,
                147,
                253,
                73,
                57,
                13
              ]
            }
          }
        },
        {
          "name": "delegationRecordHouse",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "house"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataHouse",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "house"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "payer"
              }
            ]
          }
        },
        {
          "name": "bufferRound",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "round"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                221,
                247,
                238,
                84,
                62,
                131,
                22,
                31,
                24,
                105,
                72,
                163,
                222,
                221,
                233,
                24,
                127,
                6,
                253,
                187,
                206,
                187,
                171,
                216,
                186,
                215,
                104,
                147,
                253,
                73,
                57,
                13
              ]
            }
          }
        },
        {
          "name": "delegationRecordRound",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "round"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "delegationMetadataRound",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  105,
                  111,
                  110,
                  45,
                  109,
                  101,
                  116,
                  97,
                  100,
                  97,
                  116,
                  97
                ]
              },
              {
                "kind": "account",
                "path": "round"
              }
            ],
            "program": {
              "kind": "account",
              "path": "delegationProgram"
            }
          }
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "payer"
              }
            ]
          }
        },
        {
          "name": "ownerProgram",
          "address": "FwUNcUaRbYGiWasHa6DA3xQaQJfZWCgH7UhDeBvoJcBv"
        },
        {
          "name": "delegationProgram",
          "address": "DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "flip",
      "docs": [
        "Request a direction change mid-round (owner only). The crank applies it at the",
        "first due price, terminal-first like before: if that mark liq/caps (or the cap time",
        "has passed), the round SETTLES instead. Otherwise the segment is realized into",
        "`banked`, `entry_raw` re-anchors at the fill and `dir` reverses. A SAME-direction",
        "`new_dir` is a legal re-anchor, matching the off-chain engine's `applyAction`."
      ],
      "discriminator": [
        24,
        243,
        78,
        161,
        192,
        246,
        102,
        103
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "priceUpdate"
        },
        {
          "name": "playerAuthority",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "newDir",
          "type": "i8"
        }
      ]
    },
    {
      "name": "forceClose",
      "docs": [
        "Liveness backstop: ANY signer can settle a round FORCE_CLOSE_GRACE_SECS past its",
        "`deadline_ts`. It omits the owner check and requires the deadline has elapsed",
        "plus the grace, so the crank's own time settle at the deadline always comes first",
        "and nobody picks the settle moment while the crank runs. A stalled or abandoned",
        "round can still always be unwound, releasing the house lock and crediting the",
        "player: no round can escrow the house's capital forever."
      ],
      "discriminator": [
        71,
        1,
        6,
        64,
        15,
        200,
        254,
        234
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "priceUpdate"
        },
        {
          "name": "caller",
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "fundHouse",
      "docs": [
        "Add real USDC capital to the house bankroll. Transfers `amount` from the",
        "funder's ATA into the same program-owned vault `buy_in` uses, then credits",
        "`house.balance`. Permissionless: adding capital is benign (it only ever",
        "increases the house's free balance, never moves value out).",
        "",
        "MUST run on L1 BEFORE `delegate_session` — once the HouseBalance PDA is",
        "delegated to the ER, L1 can no longer mutate it. Without this, `open`",
        "always rejects with `HouseUndercapitalized` (init_house leaves balance=0)."
      ],
      "discriminator": [
        175,
        231,
        49,
        44,
        144,
        102,
        41,
        69
      ],
      "accounts": [
        {
          "name": "funder",
          "writable": true,
          "signer": true
        },
        {
          "name": "mint"
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "funderToken",
          "writable": true
        },
        {
          "name": "vaultAuthority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "vaultToken",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "vaultAuthority"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "initFeedRegistry",
      "docs": [
        "Create the singleton feed registry. The signer becomes the admin authority."
      ],
      "discriminator": [
        43,
        102,
        107,
        110,
        199,
        57,
        0,
        63
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "registry",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  101,
                  101,
                  100,
                  115
                ]
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        },
        {
          "name": "program",
          "address": "FwUNcUaRbYGiWasHa6DA3xQaQJfZWCgH7UhDeBvoJcBv"
        },
        {
          "name": "programData",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  221,
                  247,
                  238,
                  84,
                  62,
                  131,
                  22,
                  31,
                  24,
                  105,
                  72,
                  163,
                  222,
                  221,
                  233,
                  24,
                  127,
                  6,
                  253,
                  187,
                  206,
                  187,
                  171,
                  216,
                  186,
                  215,
                  104,
                  147,
                  253,
                  73,
                  57,
                  13
                ]
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                2,
                168,
                246,
                145,
                78,
                136,
                161,
                176,
                226,
                16,
                21,
                62,
                247,
                99,
                174,
                43,
                0,
                194,
                185,
                61,
                22,
                193,
                36,
                210,
                192,
                83,
                122,
                16,
                4,
                128,
                0,
                0
              ]
            }
          }
        }
      ],
      "args": []
    },
    {
      "name": "initHouse",
      "docs": [
        "Create the shared HouseBalance ledger PDA + the program-owned vault token",
        "account (ATA of the `[b\"vault\", mint]` authority PDA) that custodies real USDC."
      ],
      "discriminator": [
        179,
        199,
        91,
        87,
        163,
        192,
        163,
        183
      ],
      "accounts": [
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "mint"
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "vaultAuthority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "vaultToken",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "vaultAuthority"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        },
        {
          "name": "associatedTokenProgram",
          "address": "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        },
        {
          "name": "program",
          "address": "FwUNcUaRbYGiWasHa6DA3xQaQJfZWCgH7UhDeBvoJcBv"
        },
        {
          "name": "programData",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  221,
                  247,
                  238,
                  84,
                  62,
                  131,
                  22,
                  31,
                  24,
                  105,
                  72,
                  163,
                  222,
                  221,
                  233,
                  24,
                  127,
                  6,
                  253,
                  187,
                  206,
                  187,
                  171,
                  216,
                  186,
                  215,
                  104,
                  147,
                  253,
                  73,
                  57,
                  13
                ]
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                2,
                168,
                246,
                145,
                78,
                136,
                161,
                176,
                226,
                16,
                21,
                62,
                247,
                99,
                174,
                43,
                0,
                194,
                185,
                61,
                22,
                193,
                36,
                210,
                192,
                83,
                122,
                16,
                4,
                128,
                0,
                0
              ]
            }
          }
        }
      ],
      "args": []
    },
    {
      "name": "initRound",
      "docs": [
        "Create the per-player Round PDA `[b\"round\", owner]` in the idle state so it",
        "can be co-delegated to the ER alongside Player + House before `open`."
      ],
      "discriminator": [
        147,
        244,
        62,
        18,
        218,
        248,
        44,
        234
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "lever",
      "docs": [
        "Request a leverage change mid-round (owner only). Same terminal-first fill as",
        "`flip`, re-anchoring at the new leverage. A SAME-leverage `new_lev` is a legal",
        "re-anchor, matching the off-chain engine's `applyAction`."
      ],
      "discriminator": [
        134,
        137,
        142,
        89,
        70,
        94,
        123,
        224
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "priceUpdate"
        },
        {
          "name": "playerAuthority",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "newLev",
          "type": "u32"
        }
      ]
    },
    {
      "name": "open",
      "docs": [
        "Request a round inside the ER: debit the player's stake and PRE-LOCK the house's",
        "maximum possible payout now, so the house is provably solvent for this round before",
        "any price moves. No entry price is taken here. The program schedules the round's own",
        "crank (authority = the round PDA, so nobody else can cancel it), and the crank fills",
        "the entry at the first price posted FILL_DELAY_SLOTS after this slot (flow.rs)."
      ],
      "discriminator": [
        228,
        220,
        155,
        71,
        199,
        189,
        60,
        45
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "priceUpdate",
          "docs": [
            "authenticated (owner + staleness) by price::read_fresh()."
          ]
        },
        {
          "name": "registry",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  101,
                  101,
                  100,
                  115
                ]
              }
            ]
          }
        },
        {
          "name": "playerAuthority",
          "signer": true
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "asset",
          "type": "u8"
        },
        {
          "name": "dir",
          "type": "i8"
        },
        {
          "name": "lev",
          "type": "u32"
        },
        {
          "name": "stake",
          "type": "u64"
        },
        {
          "name": "dur",
          "type": "i64"
        },
        {
          "name": "liq",
          "type": "u32"
        },
        {
          "name": "grace",
          "type": "u16"
        },
        {
          "name": "sl",
          "type": "u32"
        },
        {
          "name": "tp",
          "type": "u32"
        },
        {
          "name": "refund",
          "type": "u32"
        }
      ]
    },
    {
      "name": "processUndelegation",
      "discriminator": [
        196,
        28,
        41,
        206,
        48,
        37,
        51,
        167
      ],
      "accounts": [
        {
          "name": "baseAccount",
          "writable": true
        },
        {
          "name": "buffer",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  117,
                  110,
                  100,
                  101,
                  108,
                  101,
                  103,
                  97,
                  116,
                  101,
                  45,
                  98,
                  117,
                  102,
                  102,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "baseAccount"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                181,
                183,
                0,
                225,
                242,
                87,
                58,
                192,
                204,
                6,
                34,
                1,
                52,
                74,
                207,
                151,
                184,
                53,
                6,
                235,
                140,
                229,
                25,
                152,
                204,
                98,
                126,
                24,
                147,
                128,
                167,
                62
              ]
            }
          }
        },
        {
          "name": "payer",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "accountSeeds",
          "type": {
            "vec": "bytes"
          }
        }
      ]
    },
    {
      "name": "releaseIdle",
      "docs": [
        "Hand an ABANDONED session's seat back (ER, PERMISSIONLESS). A session with no open",
        "round whose last round opened/settled at least IDLE_RELEASE_SECS ago, or that never ran",
        "one (house::seat_idle), is committed + undelegated by anyone — the same teardown the owner's cash-out runs. No",
        "value moves: the player's balance lands on L1 (still theirs, withdrawable) and the till",
        "comes home for the permissionless `sweep_till`, which frees the seat for the next",
        "player in line. A live round is never touched (the crank settles it first)."
      ],
      "discriminator": [
        6,
        237,
        61,
        49,
        137,
        89,
        208,
        30
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "magicProgram",
          "address": "Magic11111111111111111111111111111111111111"
        },
        {
          "name": "magicContext",
          "writable": true,
          "address": "MagicContext1111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "setFeed",
      "docs": [
        "Register (or update/disable) the feed for an asset slot. Admin-only."
      ],
      "discriminator": [
        79,
        150,
        2,
        207,
        41,
        104,
        77,
        41
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "registry"
          ]
        },
        {
          "name": "registry",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  101,
                  101,
                  100,
                  115
                ]
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "asset",
          "type": "u8"
        },
        {
          "name": "feed",
          "type": "pubkey"
        },
        {
          "name": "feedId",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "enabled",
          "type": "bool"
        }
      ]
    },
    {
      "name": "sliceFromPot",
      "docs": [
        "Session start (L1, BEFORE delegate_session): carve one worst-case payout",
        "(`slice = max_payout(selected_stake)`, computed by the client) off the master",
        "bankroll `[house, mint]` into this player's per-session till",
        "`[house, mint, owner]`, so the delegated round settles against a till that can",
        "always cover its own payout. The till is then co-delegated to the ER alongside",
        "Player + Round (NOT the master). Self-healing: any leftover already in the till",
        "(a skipped end-sweep, or a delegate that failed after a prior slice) is folded",
        "back into the master first, so re-slicing never double-spends. Rejects with",
        "HouseUndercapitalized when the pot can't cover the slice (the operator's",
        "\"bankroll under threshold → not playable\" rule, enforced on-chain)."
      ],
      "discriminator": [
        200,
        218,
        117,
        235,
        56,
        16,
        74,
        59
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "mint"
        },
        {
          "name": "master",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "till",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "slice",
          "type": "u64"
        }
      ]
    },
    {
      "name": "sweepTill",
      "docs": [
        "Session end (L1, AFTER undelegate): return this player's till balance to the",
        "master bankroll, so losses fund the next player and the freed slice is available",
        "again (the single-pot / self-smoothing property). PERMISSIONLESS: moving a till's",
        "balance into the master can only consolidate value into the pot, never extract it,",
        "so anyone may call it — the player's own client at session end, or a keeper",
        "reclaiming an abandoned session's slice. The till must be fully settled",
        "(locked == 0) and undelegated (program-owned — a live session's delegated till is",
        "owned by the delegation program and fails the typed-account check here)."
      ],
      "discriminator": [
        156,
        41,
        0,
        166,
        141,
        82,
        6,
        118
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "mint"
        },
        {
          "name": "owner"
        },
        {
          "name": "master",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "till",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "tick",
      "docs": [
        "Continuous settler and filler. PERMISSIONLESS heartbeat the server keeper calls",
        "every slot as the crank's backstop: fills a due request inside its window, settles",
        "a terminal (liq/cap/time/SL/TP) at the live authenticated price, or no-ops. The",
        "program reads the price and renders the verdict, so the caller can NEVER choose an",
        "outcome, and a request past its window expires without a price (flow::crank_step)."
      ],
      "discriminator": [
        92,
        79,
        44,
        8,
        101,
        80,
        63,
        15
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "priceUpdate"
        },
        {
          "name": "caller",
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "tickCrank",
      "docs": [
        "The crank instruction tasks armed by the old client call (via the removed",
        "`schedule_tick`). Kept so rounds open at the upgrade keep their crank until they",
        "settle. Same step as `crank`, without the round id."
      ],
      "discriminator": [
        207,
        156,
        94,
        205,
        130,
        98,
        19,
        115
      ],
      "accounts": [
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "house",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "round",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  111,
                  117,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "player.owner",
                "account": "playerBalance"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "priceUpdate"
        }
      ],
      "args": []
    },
    {
      "name": "withdraw",
      "docs": [
        "Owner-only withdraw of play balance back to real USDC.",
        "",
        "NON-CUSTODIAL INVARIANT: `player` is re-derived from the SIGNER's pubkey",
        "(seeds `[b\"player\", owner, mint]`), so a non-owner signing this instruction",
        "derives a DIFFERENT PDA than the victim's and the `seeds`/`has_one` Anchor",
        "constraints reject the call. The explicit `require_keys_eq!` is belt-and-braces."
      ],
      "discriminator": [
        183,
        18,
        70,
        156,
        148,
        109,
        161,
        34
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true,
          "relations": [
            "player"
          ]
        },
        {
          "name": "mint"
        },
        {
          "name": "player",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  108,
                  97,
                  121,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "vaultAuthority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "vaultToken",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "vaultAuthority"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "ownerToken",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    },
    {
      "name": "withdrawHouse",
      "docs": [
        "Withdraw `amount` of FREE capital (balance - locked) from the master pot",
        "`[house2, mint]` to a token account of the same mint owned by the pot's authority.",
        "Only `master.authority` (the init_house signer, i.e. the upgrade authority) may",
        "call it. The master is never delegated, so this runs on L1 (a delegated account",
        "fails the typed-account check). Capital already carved into a till stays there",
        "until `sweep_till` returns it. The vault also backs player and till balances;",
        "only the master's own ledger is debited, by exactly the amount sent."
      ],
      "discriminator": [
        226,
        236,
        222,
        156,
        198,
        230,
        70,
        147
      ],
      "accounts": [
        {
          "name": "authority",
          "signer": true,
          "relations": [
            "master"
          ]
        },
        {
          "name": "mint"
        },
        {
          "name": "master",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  104,
                  111,
                  117,
                  115,
                  101,
                  50
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "vaultAuthority",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  118,
                  97,
                  117,
                  108,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "vaultToken",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "account",
                "path": "vaultAuthority"
              },
              {
                "kind": "const",
                "value": [
                  6,
                  221,
                  246,
                  225,
                  215,
                  101,
                  161,
                  147,
                  217,
                  203,
                  225,
                  70,
                  206,
                  235,
                  121,
                  172,
                  28,
                  180,
                  133,
                  237,
                  95,
                  91,
                  55,
                  145,
                  58,
                  140,
                  245,
                  133,
                  126,
                  255,
                  0,
                  169
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                140,
                151,
                37,
                143,
                78,
                36,
                137,
                241,
                187,
                61,
                16,
                41,
                20,
                142,
                13,
                131,
                11,
                90,
                19,
                153,
                218,
                255,
                16,
                132,
                4,
                142,
                123,
                216,
                219,
                233,
                248,
                89
              ]
            }
          }
        },
        {
          "name": "authorityToken",
          "writable": true
        },
        {
          "name": "tokenProgram",
          "address": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "feedRegistry",
      "discriminator": [
        165,
        19,
        142,
        137,
        18,
        194,
        61,
        247
      ]
    },
    {
      "name": "houseBalance",
      "discriminator": [
        29,
        10,
        76,
        116,
        157,
        112,
        195,
        141
      ]
    },
    {
      "name": "playerBalance",
      "discriminator": [
        244,
        128,
        24,
        93,
        212,
        190,
        202,
        111
      ]
    },
    {
      "name": "round",
      "discriminator": [
        87,
        127,
        165,
        51,
        73,
        78,
        116,
        174
      ]
    }
  ],
  "events": [
    {
      "name": "roundEvent",
      "discriminator": [
        13,
        252,
        78,
        75,
        207,
        163,
        191,
        114
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "stalePrice"
    },
    {
      "code": 6001,
      "name": "badPrice"
    },
    {
      "code": 6002,
      "name": "roundAlreadyOpen"
    },
    {
      "code": 6003,
      "name": "noOpenRound"
    },
    {
      "code": 6004,
      "name": "insufficientPlayerBalance"
    },
    {
      "code": 6005,
      "name": "houseUndercapitalized"
    },
    {
      "code": 6006,
      "name": "badLeverage"
    },
    {
      "code": 6007,
      "name": "notOwner"
    },
    {
      "code": 6008,
      "name": "notYetExpired"
    },
    {
      "code": 6009,
      "name": "mathOverflow"
    },
    {
      "code": 6010,
      "name": "untrustedFeed"
    },
    {
      "code": 6011,
      "name": "badDirection"
    },
    {
      "code": 6012,
      "name": "unknownAsset"
    },
    {
      "code": 6013,
      "name": "sliceTooLarge"
    },
    {
      "code": 6014,
      "name": "notUpgradeAuthority"
    },
    {
      "code": 6015,
      "name": "stakeTooSmall"
    },
    {
      "code": 6016,
      "name": "stakeTooLarge"
    },
    {
      "code": 6017,
      "name": "insufficientHouseBalance"
    },
    {
      "code": 6018,
      "name": "sessionNotIdle"
    },
    {
      "code": 6019,
      "name": "actionPending"
    },
    {
      "code": 6020,
      "name": "staleCrank"
    },
    {
      "code": 6021,
      "name": "nothingPending"
    }
  ],
  "types": [
    {
      "name": "feedEntry",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "feed",
            "type": "pubkey"
          },
          {
            "name": "feedId",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "enabled",
            "type": "bool"
          }
        ]
      }
    },
    {
      "name": "feedRegistry",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "feeds",
            "type": {
              "array": [
                {
                  "defined": {
                    "name": "feedEntry"
                  }
                },
                8
              ]
            }
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "houseBalance",
      "docs": [
        "HouseBalance backs BOTH roles in the sharding model: the singleton master pot",
        "`[HOUSE_SEED, mint]` (the bankroll; never delegated) AND each per-session till",
        "`[HOUSE_SEED, mint, owner]` (carved off the master, co-delegated with Player+Round",
        "for one ER session, swept back at end). Identical layout/SIZE for both."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "authority",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "balance",
            "type": "u64"
          },
          {
            "name": "locked",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "playerBalance",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "mint",
            "type": "pubkey"
          },
          {
            "name": "balance",
            "type": "u64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "round",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "feed",
            "type": "pubkey"
          },
          {
            "name": "dir",
            "type": "i8"
          },
          {
            "name": "lev",
            "type": "u32"
          },
          {
            "name": "stake",
            "type": "u64"
          },
          {
            "name": "entryRaw",
            "type": "i64"
          },
          {
            "name": "entryExpo",
            "type": "i32"
          },
          {
            "name": "entryTs",
            "type": "i64"
          },
          {
            "name": "banked",
            "type": "i128"
          },
          {
            "name": "maxPayout",
            "type": "u64"
          },
          {
            "name": "deadlineTs",
            "type": "i64"
          },
          {
            "name": "liqFp",
            "type": "u32"
          },
          {
            "name": "graceSecs",
            "type": "u16"
          },
          {
            "name": "slFp",
            "type": "u32"
          },
          {
            "name": "tpFp",
            "type": "u32"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "exitRaw",
            "type": "i64"
          },
          {
            "name": "exitTs",
            "type": "i64"
          },
          {
            "name": "payout",
            "type": "u64"
          },
          {
            "name": "outcome",
            "type": "u8"
          },
          {
            "name": "liqBreachTs",
            "type": "i64"
          },
          {
            "name": "refundFp",
            "type": "u32"
          }
        ]
      }
    },
    {
      "name": "roundEvent",
      "docs": [
        "Emitted on every Round state transition so the entire path is reconstructable",
        "from chain history (final committed Round + this event stream = provable trail).",
        "kind: 0 open (the entry fill), 1 flip, 2 lever, 3 settle, 4 request, 5 request",
        "dropped. price_raw/ts come from the authenticated Lazer read (0/now for 4 and 5).",
        "For kind 0/1/2, banked/dir/lev are the values AFTER the transition; for kind 3",
        "(settle) they are the final realized-segment values at close (settle does not mutate",
        "the position). outcome/payout: kind 3 the result; kind 4 what was requested (0 open,",
        "1 close, 2 flip, 3 lever) and its argument; kind 5 the status it unwound from."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "priceRaw",
            "type": "i64"
          },
          {
            "name": "ts",
            "type": "i64"
          },
          {
            "name": "banked",
            "type": "i128"
          },
          {
            "name": "dir",
            "type": "i8"
          },
          {
            "name": "lev",
            "type": "u32"
          },
          {
            "name": "equityFp",
            "type": "i128"
          },
          {
            "name": "outcome",
            "type": "u8"
          },
          {
            "name": "payout",
            "type": "u64"
          }
        ]
      }
    }
  ]
};
