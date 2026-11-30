use super::*;
use crate::duels::game::{CardInfo, DeckCard, Position, To};
use crate::duels::solo::Solo;

fn deck(seat: u8) -> Setup {
    let card = |name: String, commander: bool, copies| DeckCard {
        info: Arc::new(CardInfo {
            name,
            printing: Some(Id::new_v4()),
            image: None,
            oracle: Some("Test card".into()),
            edition: None,
            type_line: if commander {
                Some("Legendary Creature — Human".into())
            } else {
                None
            },
            power: if commander { Some("2".into()) } else { None },
            toughness: if commander { Some("2".into()) } else { None },
            mana_cost: None,
            loyalty: None,
            ..Default::default()
        }),
        copies,
        commander,
    };
    let mut cards = vec![card(format!("Commander {seat}"), true, 1)];
    if seat == 0 {
        cards.push(card("Partner 0".into(), true, 1));
    }
    let copies = 101 - cards.len() as u16;
    cards.push(card(format!("Private spell {seat}"), false, 1));
    cards.push(card(format!("Private land {seat}"), false, copies - 2));
    Setup {
        name: format!("Seat {seat}"),
        color: seat,
        deck: cards,
    }
}

fn view(client: &Client) -> Value {
    client.poll(None).unwrap().snapshot.unwrap()
}

fn id(value: &Value) -> Id {
    value.as_str().unwrap().parse().unwrap()
}

fn array(value: &Value) -> &[Value] {
    value.as_array().unwrap()
}

fn seat<'a>(snapshot: &'a Value, player: &Value) -> &'a Value {
    array(&snapshot["players"])
        .iter()
        .find(|candidate| candidate["id"] == *player)
        .unwrap()
}

fn client_for<'a>(clients: &'a [Client], ids: &[Id], player: &Value) -> &'a Client {
    &clients[ids
        .iter()
        .position(|candidate| *candidate == id(player))
        .unwrap()]
}

fn lobby(count: u8) -> (Host, Vec<Client>, Vec<Id>) {
    let (host, owner) = Host::start(0, deck(0), None).unwrap();
    let mut clients = vec![owner];
    for seat in 1..count {
        let invite = Invite::decode(&host.invite.encode(host.invite.address), None).unwrap();
        let (client, update) = Client::join(&invite, deck(seat)).unwrap();
        assert_eq!(
            array(&update.snapshot.unwrap()["players"]).len(),
            seat as usize + 1
        );
        clients.push(client);
    }
    let ids = clients
        .iter()
        .map(|client| id(&view(client)["me"]))
        .collect();
    (host, clients, ids)
}

fn pass_round(clients: &[Client], ids: &[Id]) {
    for _ in clients {
        let snapshot = view(&clients[0]);
        let next = client_for(clients, ids, &snapshot["priority"]);
        next.act(Action::Pass).unwrap();
    }
}

#[test]
fn short_code_resolves_via_udp_and_pins_a_real_tls_connection() {
    use std::{
        fs,
        process::{Command, Stdio},
    };

    // The same test executable doubles as an isolated host process.
    const HOST_FILE: &str = "MANATECA_DUEL_TEST_HOST_FILE";
    if let Some(file) = std::env::var_os(HOST_FILE) {
        let (host, client) = Host::start(0, deck(0), Some(0)).unwrap();
        let file = std::path::PathBuf::from(file);
        let temporary = file.with_extension("tmp");
        fs::write(
            &temporary,
            format!("{} {}", host.code(), host.discovery_port.unwrap()),
        )
        .unwrap();
        fs::rename(temporary, file).unwrap();
        let until = Instant::now() + Duration::from_secs(15);
        while Instant::now() < until {
            if array(&view(&client)["players"]).len() == 3 {
                thread::sleep(Duration::from_millis(250));
                return;
            }
            thread::sleep(Duration::from_millis(50));
        }
        panic!("Guests did not reach the independent host");
    }
    let directory = tempfile::tempdir().unwrap();
    let file = directory.path().join("ready.txt");
    let mut child = Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "duels::network::tests::short_code_resolves_via_udp_and_pins_a_real_tls_connection",
        ])
        .env(HOST_FILE, &file)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let result = (|| -> Result<()> {
        let until = Instant::now() + Duration::from_secs(5);
        let ready = loop {
            if let Ok(ready) = fs::read_to_string(&file) {
                break ready;
            }
            if Instant::now() >= until {
                return Err("Host did not start".into());
            }
            thread::sleep(Duration::from_millis(30));
        };
        let (code, port) = ready.split_once(' ').unwrap();
        let port = port.parse().unwrap();
        let wrong = format!(
            "{}{}",
            if code.starts_with('X') { "Y" } else { "X" },
            &code[1..]
        );
        assert!(discovery::resolve(&wrong, Some(Ipv4Addr::LOCALHOST), port).is_err());
        let discovered = discovery::resolve(&code.to_ascii_lowercase(), None, port)?;
        let (first, update) = Client::join(
            &discovered,
            Setup {
                color: 0,
                ..deck(1)
            },
        )?;
        assert_eq!(array(&update.snapshot.unwrap()["players"]).len(), 2);
        let interface = if_addrs::get_if_addrs()
            .unwrap_or_default()
            .into_iter()
            .find_map(|interface| {
                if let if_addrs::IfAddr::V4(address) = interface.addr {
                    if address.ip.is_private() {
                        return Some(address.ip);
                    }
                }
                None
            })
            .unwrap_or(Ipv4Addr::LOCALHOST);
        let direct = discovery::resolve(code, Some(interface), port)?;
        assert_eq!(*direct.address.ip(), interface);
        let (_, update) = Client::join(
            &direct,
            Setup {
                color: 0,
                ..deck(2)
            },
        )?;
        let state = update.snapshot.unwrap();
        assert_eq!(array(&state["players"]).len(), 3);
        assert_eq!(
            array(&state["players"])
                .iter()
                .map(|seat| seat["color"].as_u64().unwrap())
                .collect::<std::collections::BTreeSet<_>>()
                .len(),
            3
        );
        assert_eq!(array(&view(&first)["players"]).len(), 3);
        Ok(())
    })();
    if result.is_err() {
        let _ = child.kill();
    }
    let status = child.wait().unwrap();
    result.unwrap();
    assert!(status.success());
}

#[test]
fn solo_reuses_game_with_two_three_and_four_private_seats() {
    for count in 2..=4 {
        let mut solo = Solo::start((0..count).map(deck).collect(), vec![]).unwrap();
        let initial = solo.view().unwrap().snapshot.unwrap();
        let ids: Vec<_> = array(&initial["players"])
            .iter()
            .map(|player| id(&player["id"]))
            .collect();
        assert_eq!(ids.len(), count as usize);
        assert!(solo.switch(Id::new_v4()).is_err());
        let mut seen = vec![];
        for (index, &player) in ids.iter().enumerate() {
            let state = solo.switch(player).unwrap().snapshot.unwrap();
            assert_eq!(id(&state["me"]), player);
            assert_eq!(array(&state["hand"]).len(), 7);
            assert!(array(&state["hand"])
                .iter()
                .all(|card| id(&card["owner"]) == player));
            assert!(!state
                .to_string()
                .contains(&format!("Private land {}", (index + 1) % ids.len())));
            seen.push(id(&state["hand"][0]["id"]));
            if index == 0 {
                solo.act(Action::Mulligan).unwrap();
                solo.act(Action::Mulligan).unwrap();
                let state = solo.view().unwrap().snapshot.unwrap();
                let expected_due = if count == 2 { 2 } else { 1 };
                assert_eq!(state["bottom_due"], expected_due);
                let bottom_cards: Vec<_> = (0..expected_due)
                    .map(|i| id(&state["hand"][i]["id"]))
                    .collect();
                solo.act(Action::Keep {
                    bottom: bottom_cards,
                })
                .unwrap();
            } else {
                solo.act(Action::Keep { bottom: vec![] }).unwrap();
            }
        }
        let state = solo.view().unwrap().snapshot.unwrap();
        assert_eq!(state["stage"], "playing");
        let active = id(&state["active"]);
        solo.switch(active).unwrap();
        solo.act(Action::Advance).unwrap();
        let state = solo.view().unwrap().snapshot.unwrap();
        let card = id(&state["hand"][0]["id"]);
        solo.act(Action::Cast {
            card,
            target: "target".into(),
        })
        .unwrap();
        solo.act(Action::Pass).unwrap();
        let response = id(&solo.view().unwrap().snapshot.unwrap()["priority"]);
        assert_ne!(response, active);
        solo.switch(response).unwrap();
        solo.act(Action::Respond).unwrap();
        solo.act(Action::Ability {
            name: "Response".into(),
            target: "original".into(),
        })
        .unwrap();
        for step in 0..count {
            let state = solo.view().unwrap().snapshot.unwrap();
            assert_eq!(state["passes"], step);
            solo.switch(id(&state["priority"])).unwrap();
            solo.act(Action::Pass).unwrap();
        }
        solo.switch(response).unwrap();
        let state = solo
            .act(Action::Resolve {
                to: To::Graveyard,
                countered: false,
            })
            .unwrap()
            .snapshot
            .unwrap();
        assert_eq!(state["priority"], state["active"]);
        assert_eq!(array(&state["stack"]).len(), 1);
        let commander = array(&state["public_zones"])
            .iter()
            .find(|card| card["commander"] == true && id(&card["owner"]) == active)
            .unwrap();
        solo.switch(active).unwrap();
        solo.act(Action::CommanderDamage {
            commander: id(&commander["id"]),
            receiver: response,
            delta: 4,
            adjust_life: true,
        })
        .unwrap();
        let state = solo.switch(response).unwrap().snapshot.unwrap();
        assert_eq!(seat(&state, &state["me"])["life"], 36);
        solo.act(Action::Look { count: 2 }).unwrap();
        assert_eq!(
            array(&solo.view().unwrap().snapshot.unwrap()["private_library"]).len(),
            2
        );
        let state = solo.switch(active).unwrap().snapshot.unwrap();
        assert!(array(&state["private_library"]).is_empty());
        let reset = solo.reset().unwrap().snapshot.unwrap();
        assert_eq!(reset["stage"], "opening");
        assert_eq!(array(&reset["hand"]).len(), 7);
        assert_eq!(array(&reset["players"]).len(), count as usize);
        assert!(array(&reset["damage"]).is_empty());
        assert!(array(&reset["hand"])
            .iter()
            .all(|card| !seen.contains(&id(&card["id"]))));
    }
}

#[test]
fn private_tls_invitation_rejects_other_hosts_rooms_and_fifth_seat() {
    let (host, clients, _) = lobby(4);
    let (other_host, _) = Host::start(0, deck(0), None).unwrap();
    let mut invalid = host.invite.clone();
    invalid.certificate = other_host.invite.certificate.clone();
    assert!(Client::join(&invalid, deck(5)).is_err());
    invalid = host.invite.clone();
    invalid.room = Id::new_v4();
    assert!(Client::join(&invalid, deck(5)).is_err());
    assert!(Client::join(&host.invite, deck(5)).is_err());
    assert!(clients[0]
        .send(&Request::Poll {
            token: Id::new_v4(),
            known: None
        })
        .is_err());
    let revision = view(&clients[0])["revision"].as_u64();
    let update = clients[0].poll(revision).unwrap();
    assert!(update.snapshot.is_none());
    assert_eq!(update.connected.len(), 4);
}

#[test]
fn full_invite_joins_with_udp_unavailable_and_ignores_unreachable_routes() {
    let udp_conflict = std::net::UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).unwrap();
    let udp_port = udp_conflict.local_addr().unwrap().port();
    let (host, client) = Host::start(0, deck(0), Some(udp_port)).unwrap();
    assert!(!host.udp_available());
    let wrong_tcp = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let wrong_port = wrong_tcp.local_addr().unwrap().port();
    let address = host.invite.address;
    let routes = vec![SocketAddrV4::new(Ipv4Addr::LOCALHOST, wrong_port), address];
    let invitation = discovery::join_route(&host.code(), None, routes, udp_port).unwrap();
    assert_eq!(invitation.address, address);
    assert_eq!(invitation.certificate, host.invite.certificate);
    let (_, joined) = Client::join(&invitation, deck(1)).unwrap();
    assert_eq!(array(&joined.snapshot.unwrap()["players"]).len(), 2);
    assert_eq!(array(&view(&client)["players"]).len(), 2);
}

#[test]
fn four_seats_play_opening_privately_then_resolve_a_shared_stack_and_combat() {
    let (_host, clients, ids) = lobby(4);
    assert!(clients[0].act(Action::Start).is_err());
    for client in &clients {
        client.act(Action::Ready { value: true }).unwrap();
    }
    assert!(clients[1].act(Action::Start).is_err());
    clients[0].act(Action::Start).unwrap();
    for (i, client) in clients.iter().enumerate() {
        let snapshot = view(client);
        assert_eq!(snapshot["stage"], "opening");
        assert_eq!(array(&snapshot["hand"]).len(), 7);
        assert_eq!(array(&snapshot["public_zones"]).len(), 5);
        assert!(array(&snapshot["hand"])
            .iter()
            .all(|card| id(&card["owner"]) == ids[i]));
        assert!(!snapshot
            .to_string()
            .contains(&format!("Private land {}", (i + 1) % 4)));
        assert!(array(&snapshot["private_library"]).is_empty());
        assert_eq!(seat(&snapshot, &snapshot["me"])["life"], 40);
    }
    clients[0].act(Action::Mulligan).unwrap();
    assert_eq!(view(&clients[0])["bottom_due"], 0);
    clients[0].act(Action::Mulligan).unwrap();
    assert_eq!(view(&clients[0])["bottom_due"], 1);
    assert!(clients[0].act(Action::Keep { bottom: vec![] }).is_err());
    let first = view(&clients[0]);
    let bottom = id(&first["hand"][0]["id"]);
    clients[0]
        .act(Action::Keep {
            bottom: vec![bottom],
        })
        .unwrap();
    assert!(clients[0].act(Action::Mulligan).is_err());
    for client in &clients[1..] {
        client.act(Action::Keep { bottom: vec![] }).unwrap();
    }

    let beginning = view(&clients[0]);
    assert_eq!(beginning["stage"], "playing");
    let active_id = id(&beginning["active"]);
    let active = client_for(&clients, &ids, &beginning["active"]);
    let before_draw = array(&view(active)["hand"]).len();
    active.act(Action::Advance).unwrap();
    pass_round(&clients, &ids);
    let drawn = view(active);
    assert_eq!(drawn["phase"], "draw");
    assert_eq!(array(&drawn["hand"]).len(), before_draw + 1);
    pass_round(&clients, &ids);
    assert_eq!(view(active)["phase"], "main");

    active.act(Action::Look { count: 3 }).unwrap();
    let top = view(active);
    let looked = id(&top["private_library"][0]["id"]);
    let response_index =
        (ids.iter().position(|player| *player == active_id).unwrap() + 1) % ids.len();
    let responder = &clients[response_index];
    let public = view(responder);
    assert!(array(&public["private_library"]).is_empty());
    assert!(!public.to_string().contains(&looked.to_string()));
    assert!(responder
        .act(Action::Move {
            cards: vec![looked],
            to: To::Hand,
            shuffle: false
        })
        .is_err());
    assert_eq!(view(responder)["revision"], public["revision"]);
    active.act(Action::RevealTop { count: 1 }).unwrap();
    assert_eq!(id(&view(responder)["revealed"][0]["id"]), looked);
    active.act(Action::Search).unwrap();
    assert!(array(&view(active)["private_library"]).len() > 80);
    assert!(array(&view(responder)["private_library"]).is_empty());
    active
        .act(Action::Move {
            cards: vec![looked],
            to: To::Hand,
            shuffle: true,
        })
        .unwrap();
    assert!(array(&view(active)["private_library"]).is_empty());

    let card = array(&view(active)["public_zones"])
        .iter()
        .find(|c| c["zone"] == "command" && c["owner"] == view(active)["me"])
        .map(|c| id(&c["id"]))
        .unwrap();
    active
        .act(Action::Cast {
            card,
            target: "Seat 2".into(),
        })
        .unwrap();
    active.act(Action::Pass).unwrap();
    assert_eq!(id(&view(responder)["priority"]), ids[response_index]);
    responder.act(Action::Respond).unwrap();
    responder
        .act(Action::Ability {
            name: "Response".into(),
            target: "Original spell".into(),
        })
        .unwrap();
    let snapshot = view(active);
    assert_eq!(snapshot["passes"], 0);
    assert_eq!(array(&snapshot["stack"]).len(), 2);
    let mut acting = responder;
    for _ in 0..3 {
        acting.act(Action::Pass).unwrap();
        let snapshot = view(active);
        assert_eq!(snapshot["resolving"], false);
        acting = client_for(&clients, &ids, &snapshot["priority"]);
    }
    acting.act(Action::Pass).unwrap();
    assert_eq!(view(responder)["resolving"], true);
    responder
        .act(Action::Resolve {
            to: To::Graveyard,
            countered: false,
        })
        .unwrap();
    let snapshot = view(active);
    assert_eq!(snapshot["priority"], snapshot["active"]);
    assert_eq!(array(&snapshot["stack"]).len(), 1);
    pass_round(&clients, &ids);
    active
        .act(Action::Resolve {
            to: To::Battlefield,
            countered: false,
        })
        .unwrap();
    pass_round(&clients, &ids);
    assert_eq!(view(active)["phase"], "combat");
    active
        .act(Action::Tap {
            cards: vec![card],
            value: false,
        })
        .unwrap();
    active
        .act(Action::Counter {
            cards: vec![card],
            name: "+1/+1".into(),
            delta: 2,
        })
        .unwrap();
    active
        .act(Action::Attack {
            cards: vec![card],
            player: Some(ids[response_index]),
        })
        .unwrap();
    responder
        .act(Action::Token {
            name: "Soldier".into(),
            count: 1,
        })
        .unwrap();
    let state = view(responder);
    let token = array(&state["battlefield"])
        .iter()
        .find(|c| c["token"] == true)
        .unwrap();
    responder
        .act(Action::Block {
            cards: vec![id(&token["id"])],
            attacker: Some(card),
        })
        .unwrap();
    let state = view(active);
    let permanent = array(&state["battlefield"])
        .iter()
        .find(|c| id(&c["id"]) == card)
        .unwrap();
    assert_eq!(permanent["tapped"], true);
    assert_eq!(permanent["counters"]["+1/+1"], 2);
    assert!(array(&state["battlefield"])
        .iter()
        .any(|c| c["token"] == true && id(&c["blocking"]) == card));
    assert_eq!(view(responder)["battlefield"], state["battlefield"]);
    assert_eq!(view(responder)["events"], state["events"]);
}

#[test]
fn heads_up_skip_draw_damage_is_idempotent_and_reconnect_resynchronizes() {
    let (host, clients, ids) = lobby(2);
    for client in &clients {
        client.act(Action::Ready { value: true }).unwrap();
    }
    clients[0].act(Action::Start).unwrap();
    for client in &clients {
        client.act(Action::Keep { bottom: vec![] }).unwrap();
    }
    let snapshot = view(&clients[0]);
    let active = client_for(&clients, &ids, &snapshot["active"]);
    active.act(Action::Advance).unwrap();
    pass_round(&clients, &ids);
    assert_eq!(view(active)["phase"], "main");
    assert_eq!(array(&view(active)["hand"]).len(), 7);
    let commanders: Vec<_> = array(&snapshot["public_zones"])
        .iter()
        .filter(|card| id(&card["owner"]) == ids[0])
        .map(|card| id(&card["id"]))
        .collect();
    let action = Request::Act {
        token: clients[0].token,
        nonce: Id::new_v4(),
        action: Action::CommanderDamage {
            commander: commanders[0],
            receiver: ids[1],
            delta: 21,
            adjust_life: true,
        },
    };
    clients[0].send(&action).unwrap();
    clients[0].send(&action).unwrap();
    clients[0]
        .act(Action::CommanderDamage {
            commander: commanders[1],
            receiver: ids[1],
            delta: 3,
            adjust_life: false,
        })
        .unwrap();
    host.room
        .lock()
        .unwrap()
        .players
        .get_mut(&clients[1].token)
        .unwrap()
        .seen = Instant::now() - PRESENCE - Duration::from_secs(1);
    assert!(!clients[0].poll(None).unwrap().connected.contains(&ids[1]));
    let resumed = clients[1].clone();
    let state = view(&resumed);
    assert!(clients[0].poll(None).unwrap().connected.contains(&ids[1]));
    assert_eq!(seat(&state, &state["me"])["life"], 19);
    assert_eq!(state["damage"][0]["amount"], 21);
    assert_eq!(state["damage"][1]["amount"], 3);
    assert!(resumed
        .poll(state["revision"].as_u64())
        .unwrap()
        .snapshot
        .is_none());
    resumed
        .act(Action::CommanderDamage {
            commander: commanders[0],
            receiver: ids[1],
            delta: -2,
            adjust_life: true,
        })
        .unwrap();
    let state = view(&resumed);
    assert_eq!(seat(&state, &state["me"])["life"], 21);
    assert_eq!(state["damage"][0]["amount"], 19);
    assert_eq!(state["damage"][1]["amount"], 3);
}

#[test]
fn london_mulligan_cr103_5_multiplayer_free_first_mulligan() {
    let (_host, clients, _ids) = lobby(4);
    for client in &clients {
        client.act(Action::Ready { value: true }).unwrap();
    }
    clients[0].act(Action::Start).unwrap();

    // Initial opening state: 7 cards in hand, 0 bottom due
    assert_eq!(view(&clients[0])["bottom_due"], 0);
    assert_eq!(array(&view(&clients[0])["hand"]).len(), 7);

    // 1st mulligan in 4-player Commander is free (CR 103.5c)
    clients[0].act(Action::Mulligan).unwrap();
    assert_eq!(view(&clients[0])["bottom_due"], 0);
    assert_eq!(array(&view(&clients[0])["hand"]).len(), 7);

    // 2nd mulligan requires 1 card on bottom
    clients[0].act(Action::Mulligan).unwrap();
    assert_eq!(view(&clients[0])["bottom_due"], 1);
    assert_eq!(array(&view(&clients[0])["hand"]).len(), 7);

    // 3rd mulligan requires 2 cards on bottom
    clients[0].act(Action::Mulligan).unwrap();
    assert_eq!(view(&clients[0])["bottom_due"], 2);
    assert_eq!(array(&view(&clients[0])["hand"]).len(), 7);

    // Keeping with wrong number of cards is rejected
    assert!(clients[0].act(Action::Keep { bottom: vec![] }).is_err());

    // Keeping with exactly 2 cards succeeds
    let c0 = id(&view(&clients[0])["hand"][0]["id"]);
    let c1 = id(&view(&clients[0])["hand"][1]["id"]);
    clients[0]
        .act(Action::Keep {
            bottom: vec![c0, c1],
        })
        .unwrap();

    // After keeping, hand has 5 cards (7 - 2)
    assert_eq!(array(&view(&clients[0])["hand"]).len(), 5);
}

#[test]
fn london_mulligan_cr103_5_duel_no_free_mulligan() {
    let (_host, clients, _ids) = lobby(2);
    for client in &clients {
        client.act(Action::Ready { value: true }).unwrap();
    }
    clients[0].act(Action::Start).unwrap();

    // Initial opening state: 7 cards in hand, 0 bottom due
    assert_eq!(view(&clients[0])["bottom_due"], 0);
    assert_eq!(array(&view(&clients[0])["hand"]).len(), 7);

    // 1st mulligan in 1v1 duel is NOT free (CR 103.5a): 1 card due to bottom immediately
    clients[0].act(Action::Mulligan).unwrap();
    assert_eq!(view(&clients[0])["bottom_due"], 1);
    assert_eq!(array(&view(&clients[0])["hand"]).len(), 7);

    // 2nd mulligan requires 2 cards on bottom
    clients[0].act(Action::Mulligan).unwrap();
    assert_eq!(view(&clients[0])["bottom_due"], 2);
    assert_eq!(array(&view(&clients[0])["hand"]).len(), 7);

    // Keeping with 2 cards succeeds
    let c0 = id(&view(&clients[0])["hand"][0]["id"]);
    let c1 = id(&view(&clients[0])["hand"][1]["id"]);
    clients[0]
        .act(Action::Keep {
            bottom: vec![c0, c1],
        })
        .unwrap();

    assert_eq!(array(&view(&clients[0])["hand"]).len(), 5);
}

#[test]
fn commander_tax_and_zone_choices_cr903() {
    let (_host, clients, ids) = lobby(2);
    for client in &clients {
        client.act(Action::Ready { value: true }).unwrap();
    }
    clients[0].act(Action::Start).unwrap();
    for client in &clients {
        client.act(Action::Keep { bottom: vec![] }).unwrap();
    }

    let snapshot = view(&clients[0]);
    let active = client_for(&clients, &ids, &snapshot["active"]);
    let active_id = id(&snapshot["active"]);

    // Advance to main phase
    active.act(Action::Advance).unwrap();
    pass_round(&clients, &ids);
    assert_eq!(view(active)["phase"], "main");

    let active_snap = view(active);
    let my_commanders: Vec<_> = array(&active_snap["public_zones"])
        .iter()
        .filter(|card| id(&card["owner"]) == active_id && card["commander"] == true)
        .collect();
    assert!(!my_commanders.is_empty());
    let cmd1_id = id(&my_commanders[0]["id"]);

    // Initially in command zone with 0 casts
    assert_eq!(my_commanders[0]["zone"], "command");
    assert_eq!(my_commanders[0]["commander_casts"], 0);

    // 1st cast from command zone: tax is 0
    active
        .act(Action::Cast {
            card: cmd1_id,
            target: "".into(),
        })
        .unwrap();
    let cast_snap = view(active);
    assert_eq!(array(&cast_snap["stack"]).len(), 1);
    assert_eq!(
        cast_snap["stack"][0]["name"],
        my_commanders[0]["info"]["name"].as_str().unwrap()
    );

    // Resolve to battlefield
    pass_round(&clients, &ids);
    active
        .act(Action::Resolve {
            to: To::Battlefield,
            countered: false,
        })
        .unwrap();

    let bf_snap = view(active);
    let on_bf = array(&bf_snap["battlefield"])
        .iter()
        .find(|c| id(&c["id"]) == cmd1_id)
        .unwrap();
    assert_eq!(on_bf["commander_casts"], 1);

    // Commander dies / moved to graveyard
    active
        .act(Action::Move {
            cards: vec![cmd1_id],
            to: To::Graveyard,
            shuffle: false,
        })
        .unwrap();

    // Owner uses Action::CommandZoneChoice to return commander to command zone (CR 903.9a)
    active
        .act(Action::CommandZoneChoice {
            card: cmd1_id,
            to_command: true,
        })
        .unwrap();

    let cmd_snap = view(active);
    let back_in_cmd = array(&cmd_snap["public_zones"])
        .iter()
        .find(|c| id(&c["id"]) == cmd1_id)
        .unwrap();
    assert_eq!(back_in_cmd["zone"], "command");
    assert_eq!(back_in_cmd["commander_casts"], 1);

    // 2nd cast from command zone: tax is +2
    active
        .act(Action::Cast {
            card: cmd1_id,
            target: "".into(),
        })
        .unwrap();
    let cast2_snap = view(active);
    assert_eq!(array(&cast2_snap["stack"]).len(), 1);
    let expected_taxed_name = format!(
        "{} (+{{2}})",
        my_commanders[0]["info"]["name"].as_str().unwrap()
    );
    assert_eq!(cast2_snap["stack"][0]["name"], expected_taxed_name);

    // Counter it to graveyard
    pass_round(&clients, &ids);
    active
        .act(Action::Resolve {
            to: To::Graveyard,
            countered: true,
        })
        .unwrap();

    // Even though countered, commander_casts is preserved at 2
    active
        .act(Action::CommandZoneChoice {
            card: cmd1_id,
            to_command: true,
        })
        .unwrap();
    let cmd2_snap = view(active);
    let back_again = array(&cmd2_snap["public_zones"])
        .iter()
        .find(|c| id(&c["id"]) == cmd1_id)
        .unwrap();
    assert_eq!(back_again["commander_casts"], 2);

    // 3rd cast from command zone: tax is +4
    active
        .act(Action::Cast {
            card: cmd1_id,
            target: "".into(),
        })
        .unwrap();
    let cast3_snap = view(active);
    let expected_taxed_name4 = format!(
        "{} (+{{4}})",
        my_commanders[0]["info"]["name"].as_str().unwrap()
    );
    assert_eq!(cast3_snap["stack"][0]["name"], expected_taxed_name4);

    // Partner commander independent tax verification
    if my_commanders.len() > 1 {
        let partner_id = id(&my_commanders[1]["id"]);
        let partner = array(&cast3_snap["public_zones"])
            .iter()
            .find(|c| id(&c["id"]) == partner_id)
            .unwrap();
        assert_eq!(partner["commander_casts"], 0);
    }
}

#[test]
fn scry_and_surveil_cr701_mechanics() {
    let (_host, clients, ids) = lobby(2);
    for client in &clients {
        client.act(Action::Ready { value: true }).unwrap();
    }
    clients[0].act(Action::Start).unwrap();
    for client in &clients {
        client.act(Action::Keep { bottom: vec![] }).unwrap();
    }

    let snapshot = view(&clients[0]);
    let active = client_for(&clients, &ids, &snapshot["active"]);
    let active_id = id(&snapshot["active"]);

    // Active player looks at the top 3 cards
    active.act(Action::Look { count: 3 }).unwrap();
    let snap = view(active);
    let viewed_cards = array(&snap["private_library"]);
    assert_eq!(viewed_cards.len(), 3);

    let card_a = id(&viewed_cards[0]["id"]);
    let card_b = id(&viewed_cards[1]["id"]);
    let card_c = id(&viewed_cards[2]["id"]);

    // Scry 3: Put card_a on top, card_b and card_c on bottom (CR 701.18)
    active
        .act(Action::Scry {
            top: vec![card_a],
            bottom: vec![card_b, card_c],
        })
        .unwrap();

    let scry_snap = view(active);
    assert!(array(&scry_snap["private_library"]).is_empty()); // viewed is cleared

    // Next draw must draw card_a (which was placed on top)
    active.act(Action::Draw { count: 1 }).unwrap();
    let draw_snap = view(active);
    let hand = array(&draw_snap["hand"]);
    assert!(hand.iter().any(|c| id(&c["id"]) == card_a));

    // Now test Surveil 3: (CR 701.42)
    active.act(Action::Look { count: 3 }).unwrap();
    let snap2 = view(active);
    let surv_viewed = array(&snap2["private_library"]);
    assert_eq!(surv_viewed.len(), 3);
    let s_card1 = id(&surv_viewed[0]["id"]);
    let s_card2 = id(&surv_viewed[1]["id"]);
    let s_card3 = id(&surv_viewed[2]["id"]);

    // Surveil 3: Send s_card1 and s_card2 to graveyard, keep s_card3 on top
    active
        .act(Action::Surveil {
            to_graveyard: vec![s_card1, s_card2],
            top: vec![s_card3],
        })
        .unwrap();

    let surv_snap = view(active);
    assert!(array(&surv_snap["private_library"]).is_empty());
    let public_zones = array(&surv_snap["public_zones"]);
    let in_grave1 = public_zones
        .iter()
        .find(|c| id(&c["id"]) == s_card1 && c["zone"] == "graveyard");
    let in_grave2 = public_zones
        .iter()
        .find(|c| id(&c["id"]) == s_card2 && c["zone"] == "graveyard");
    assert!(in_grave1.is_some(), "s_card1 must be in graveyard");
    assert!(in_grave2.is_some(), "s_card2 must be in graveyard");

    // Next draw must draw s_card3 (kept on top)
    active.act(Action::Draw { count: 1 }).unwrap();
    let draw_snap2 = view(active);
    let hand2 = array(&draw_snap2["hand"]);
    assert!(hand2.iter().any(|c| id(&c["id"]) == s_card3));

    // Hidden information integrity: other clients must NOT see active's private library
    let non_active_client = &clients[if ids[0] == active_id { 1 } else { 0 }];
    let opponent_snap = view(non_active_client);
    assert!(
        array(&opponent_snap["private_library"]).is_empty(),
        "Opponents must never see private library cards"
    );
}

#[test]
fn selective_reveal_hand_and_hidden_information_privacy_audit() {
    let (host, owner) = Host::start(0, deck(0), None).unwrap();
    let invite = Invite::decode(&host.invite.encode(host.invite.address), None).unwrap();
    let (client2, _) = Client::join(&invite, deck(1)).unwrap();
    let client1 = owner;

    // Test Host Setting Max Players
    client1.act(Action::SetMaxPlayers { count: 2 }).unwrap();
    assert_eq!(view(&client1)["max_players"], 2);
    assert_eq!(view(&client2)["max_players"], 2);

    // 3rd client tries to join 2-seat room -> must be rejected
    let client3_res = Client::join(&invite, deck(2));
    assert!(
        client3_res.is_err(),
        "Room capped at 2 must reject 3rd player"
    );

    // Both ready and start
    client1.act(Action::Ready { value: true }).unwrap();
    client2.act(Action::Ready { value: true }).unwrap();
    client1.act(Action::Start).unwrap();

    // London Mulligan: keep both hands
    client1.act(Action::Keep { bottom: vec![] }).unwrap();
    client2.act(Action::Keep { bottom: vec![] }).unwrap();

    let snap1 = view(&client1);
    let _snap2 = view(&client2);
    assert_eq!(snap1["stage"], "playing");

    let alice_hand = array(&snap1["hand"]);
    assert!(alice_hand.len() >= 7, "Alice has at least 7 cards in hand");
    let alice_card0 = id(&alice_hand[0]["id"]);
    let alice_card1 = id(&alice_hand[1]["id"]);

    // Opponent Bob sees Alice has hand_count == alice_hand.len(), but Bob's hand array does NOT contain Alice's cards
    let bob_view_before = view(&client2);
    assert!(array(&bob_view_before["revealed"]).is_empty());
    assert!(!bob_view_before["hand"]
        .to_string()
        .contains(&alice_card0.to_string()));

    // Alice reveals ONLY card 0 (e.g. from tutor or explicit reveal)
    client1
        .act(Action::RevealHand {
            cards: vec![alice_card0],
        })
        .unwrap();

    let bob_view_revealed = view(&client2);
    let revealed = array(&bob_view_revealed["revealed"]);
    assert_eq!(
        revealed.len(),
        1,
        "Only 1 card must be revealed to opponents"
    );
    assert_eq!(
        id(&revealed[0]["id"]),
        alice_card0,
        "The exact chosen card is revealed"
    );
    assert!(
        !revealed.iter().any(|c| id(&c["id"]) == alice_card1),
        "Other hand cards are NOT revealed"
    );

    // Alice dismisses / closes revealed cards
    client1.act(Action::RevealHand { cards: vec![] }).unwrap();
    let bob_view_cleared = view(&client2);
    assert!(
        array(&bob_view_cleared["revealed"]).is_empty(),
        "Revealed cards cleared cleanly"
    );

    // Alice searches library (tutor)
    client1.act(Action::Search).unwrap();
    let alice_tutor_snap = view(&client1);
    let viewed_lib = array(&alice_tutor_snap["private_library"]);
    assert!(viewed_lib.len() > 80, "Alice sees her library during tutor");

    // Bob still sees EMPTY private_library
    let bob_tutor_snap = view(&client2);
    assert!(
        array(&bob_tutor_snap["private_library"]).is_empty(),
        "Bob sees ZERO cards of Alice's library"
    );

    // Alice reveals 1 card directly from tutor search before adding to hand
    let tutored_card = id(&viewed_lib[0]["id"]);
    client1
        .act(Action::RevealHand {
            cards: vec![tutored_card],
        })
        .unwrap();

    let bob_tutored_reveal = view(&client2);
    let bob_rev = array(&bob_tutored_reveal["revealed"]);
    assert_eq!(bob_rev.len(), 1);
    assert_eq!(id(&bob_rev[0]["id"]), tutored_card);

    // Alice moves tutored card to hand and shuffles
    client1
        .act(Action::Move {
            cards: vec![tutored_card],
            to: To::Hand,
            shuffle: true,
        })
        .unwrap();

    // After move & shuffle, viewed library is closed
    assert!(array(&view(&client1)["private_library"]).is_empty());
}

#[test]
fn fabled_passage_activation_and_resolution_under_and_over_four_lands() {
    let mut solo = Solo::start((0..2).map(deck).collect(), vec![]).unwrap();
    let initial = solo.view().unwrap().snapshot.unwrap();
    let _p1 = id(&initial["players"][0]["id"]);
    let p2 = id(&initial["players"][1]["id"]);

    // Keep opening hands
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p2).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let snap = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap["stage"], "playing");

    // Active player advances Untap -> Upkeep -> Main (turn 1 skips draw)
    let active = id(&snap["active"]);
    solo.switch(active).unwrap();
    solo.act(Action::Advance).unwrap();
    solo.act(Action::Advance).unwrap();

    let active_snap = solo.view().unwrap().snapshot.unwrap();
    let hand_cards = array(&active_snap["hand"]);
    let land_ids: Vec<Id> = hand_cards
        .iter()
        .filter(|c| {
            c["info"]["name"]
                .as_str()
                .unwrap()
                .to_lowercase()
                .contains("land")
        })
        .map(|c| id(&c["id"]))
        .collect();
    let card1 = land_ids[0];
    let card2 = land_ids[1];
    let card3 = land_ids[2];

    // Place 3 lands onto battlefield
    solo.act(Action::Place {
        cards: vec![card1, card2, card3],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Now card1 is Fabled Passage on battlefield
    // Activate passage
    solo.act(Action::ActivatePassage { card: card1 }).unwrap();
    let snap_stack = solo.view().unwrap().snapshot.unwrap();
    let stack = array(&snap_stack["stack"]);
    assert_eq!(stack.len(), 1, "Activated ability must be on stack");

    // Resolve passage with a basic land from library (< 4 lands)
    solo.act(Action::Search).unwrap();
    let lib_snap = solo.view().unwrap().snapshot.unwrap();
    let searched_land = lib_snap["private_library"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| {
            c["info"]["name"]
                .as_str()
                .unwrap()
                .to_lowercase()
                .contains("land")
        })
        .map(|c| id(&c["id"]))
        .unwrap();

    solo.act(Action::ResolvePassage {
        basic_land: Some(searched_land),
    })
    .unwrap();

    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let on_board = array(&snap_after["battlefield"]);
    let fetched = on_board
        .iter()
        .find(|c| id(&c["id"]) == searched_land)
        .unwrap();
    // With card2, card3, and fetched land -> exactly 3 lands total (< 4)
    // So the fetched land remains tapped
    assert!(
        fetched["tapped"].as_bool().unwrap(),
        "With < 4 lands, fetched land stays tapped"
    );

    // Now test with >= 4 lands:
    // Put another land on board (now 4 lands total)
    let remaining_lands: Vec<Id> = array(&snap_after["hand"])
        .iter()
        .filter(|c| {
            c["info"]["name"]
                .as_str()
                .unwrap()
                .to_lowercase()
                .contains("land")
        })
        .map(|c| id(&c["id"]))
        .collect();
    let card4 = remaining_lands[0];
    solo.act(Action::Place {
        cards: vec![card4],
        position: Position { x: 60, y: 50 },
        pile: false,
    })
    .unwrap();

    // Spawn and place another Passage
    let card5 = remaining_lands[1];
    solo.act(Action::Place {
        cards: vec![card5],
        position: Position { x: 70, y: 50 },
        pile: false,
    })
    .unwrap();

    solo.act(Action::ActivatePassage { card: card5 }).unwrap();
    solo.act(Action::Search).unwrap();
    let lib_snap2 = solo.view().unwrap().snapshot.unwrap();
    let searched_land2 = lib_snap2["private_library"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| {
            c["info"]["name"]
                .as_str()
                .unwrap()
                .to_lowercase()
                .contains("land")
        })
        .map(|c| id(&c["id"]))
        .unwrap();

    // Resolve with >= 4 lands:
    solo.act(Action::ResolvePassage {
        basic_land: Some(searched_land2),
    })
    .unwrap();

    let snap_after2 = solo.view().unwrap().snapshot.unwrap();
    let on_board2 = array(&snap_after2["battlefield"]);
    let fetched2 = on_board2
        .iter()
        .find(|c| id(&c["id"]) == searched_land2)
        .unwrap();
    // With 4+ lands, Fabled Passage untaps the searched land!
    assert!(
        !fetched2["tapped"].as_bool().unwrap(),
        "With 4+ lands, Fabled Passage UNTAPS the searched land!"
    );
}

#[test]
fn solo_bot_mode_handles_opening_and_plays_turns() {
    // Human is Seat 0, Bot is Seat 1
    let mut solo = Solo::start((0..2).map(deck).collect(), vec![1]).unwrap();
    let initial = solo.view().unwrap().snapshot.unwrap();

    // Verify human has not kept yet, but Bot has AUTOMATICALLY kept its opening hand!
    let p_bot = array(&initial["players"])
        .iter()
        .find(|p| p["name"] == "Seat 1")
        .unwrap();
    assert!(
        p_bot["kept"].as_bool().unwrap(),
        "Bot must automatically decide and keep opening hand"
    );

    // Human keeps
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    let snap_play = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        snap_play["stage"], "playing",
        "Game transitions to playing smoothly"
    );

    // If active player is Human, pass priority
    solo.act(Action::PassTurn).unwrap();
    let snap_after_turn = solo.view().unwrap().snapshot.unwrap();
    assert!(snap_after_turn["events"].as_array().unwrap().len() > 0);
}

fn custom_deck(seat: u8, custom_cards: Vec<(&'static str, &'static str, &'static str)>) -> Setup {
    let make_card =
        |name: &str, type_line: &str, mana_cost: &str, commander: bool, copies: u16| DeckCard {
            info: Arc::new(CardInfo {
                name: name.to_string(),
                printing: Some(Id::new_v4()),
                image: None,
                oracle: Some(name.to_string()),
                edition: None,
                type_line: Some(type_line.to_string()),
                power: if type_line.contains("Creature") {
                    Some("2".into())
                } else {
                    None
                },
                toughness: if type_line.contains("Creature") {
                    Some("2".into())
                } else {
                    None
                },
                mana_cost: Some(mana_cost.to_string()),
                loyalty: if type_line.contains("Planeswalker") {
                    Some("5".into())
                } else {
                    None
                },
                ..Default::default()
            }),
            copies,
            commander,
        };
    let mut cards = vec![make_card(
        &format!("Commander {seat}"),
        "Creature",
        "{2}{W}",
        true,
        1,
    )];
    for (name, type_line, cost) in custom_cards {
        cards.push(make_card(name, type_line, cost, false, 1));
    }
    let remaining = 100u16.saturating_sub(cards.len() as u16);
    cards.push(make_card("Basic Land Island", "Land", "", false, remaining));
    Setup {
        name: format!("Player {seat}"),
        color: seat,
        deck: cards,
    }
}

fn ensure_card_in_hand(solo: &mut Solo, name: &str) -> Id {
    let snap = solo.view().unwrap().snapshot.unwrap();
    if let Some(c) = array(&snap["hand"]).iter().find(|c| {
        c["info"]["name"]
            .as_str()
            .is_some_and(|n| n.eq_ignore_ascii_case(name))
    }) {
        return id(&c["id"]);
    }
    solo.act(Action::Search).unwrap();
    let lib_snap = solo.view().unwrap().snapshot.unwrap();
    let card = array(&lib_snap["private_library"])
        .iter()
        .find(|c| {
            c["info"]["name"]
                .as_str()
                .is_some_and(|n| n.eq_ignore_ascii_case(name))
        })
        .expect("card in library");
    let cid = id(&card["id"]);
    solo.act(Action::Move {
        cards: vec![cid],
        to: To::Hand,
        shuffle: false,
    })
    .unwrap();
    solo.act(Action::CloseLibrary).unwrap();
    cid
}

fn advance_to_main(solo: &mut Solo) {
    let mut count = 0;
    while count < 6 {
        count += 1;
        let snap = solo.view().unwrap().snapshot.unwrap();
        if snap["phase"] == "main" || snap["phase"] == "second_main" {
            break;
        }
        let active = id(&snap["active"]);
        solo.switch(active).unwrap();
        let _ = solo.act(Action::Advance);
    }
}

fn advance_until_seat_active_main(solo: &mut Solo, seat: Id) {
    for _ in 0..60 {
        let snap = solo.view().unwrap().snapshot.unwrap();
        let active = id(&snap["active"]);
        let phase = snap["phase"].as_str().unwrap_or("");
        if active == seat
            && (phase == "main" || phase == "second_main")
            && array(&snap["stack"]).is_empty()
        {
            solo.switch(seat).unwrap();
            return;
        }
        if !array(&snap["stack"]).is_empty() {
            let seats = solo.seats().to_vec();
            for s in seats {
                solo.switch(s).unwrap();
                let _ = solo.act(Action::Pass);
            }
            solo.switch(active).unwrap();
            let _ = solo.act(Action::Resolve {
                to: To::Graveyard,
                countered: false,
            });
            continue;
        }
        solo.switch(active).unwrap();
        let _ = solo.act(Action::Advance);
    }
    solo.switch(seat).unwrap();
}

fn setup_active_seat_with_lands(solo: &mut Solo, seat: Id, land_count: usize) {
    for _ in 0..60 {
        let snap = solo.view().unwrap().snapshot.unwrap();
        let active = id(&snap["active"]);
        let phase = snap["phase"].as_str().unwrap_or("");
        if active == seat
            && (phase == "main" || phase == "second_main")
            && array(&snap["stack"]).is_empty()
        {
            break;
        }
        if !array(&snap["stack"]).is_empty() {
            let seats = solo.seats().to_vec();
            for s in seats {
                solo.switch(s).unwrap();
                let _ = solo.act(Action::Pass);
            }
            solo.switch(active).unwrap();
            let _ = solo.act(Action::Resolve {
                to: To::Graveyard,
                countered: false,
            });
            continue;
        }
        solo.switch(active).unwrap();
        let _ = solo.act(Action::Advance);
    }
    solo.switch(seat).unwrap();

    let snap = solo.view().unwrap().snapshot.unwrap();
    let current_lands = array(&snap["battlefield"])
        .iter()
        .filter(|c| {
            c["controller"] == seat.to_string()
                && c["info"]["type_line"]
                    .as_str()
                    .unwrap_or("")
                    .contains("Land")
        })
        .count();

    if current_lands < land_count {
        let needed = land_count - current_lands;
        solo.act(Action::Search).unwrap();
        let lib_snap = solo.view().unwrap().snapshot.unwrap();
        let land_ids: Vec<Id> = array(&lib_snap["private_library"])
            .iter()
            .filter(|c| {
                c["info"]["type_line"]
                    .as_str()
                    .unwrap_or("")
                    .contains("Land")
            })
            .take(needed)
            .map(|c| id(&c["id"]))
            .collect();
        solo.act(Action::Move {
            cards: land_ids,
            to: To::Battlefield,
            shuffle: false,
        })
        .unwrap();
        solo.act(Action::CloseLibrary).unwrap();
    }
}

#[test]
fn rules_automation_divination_draws_two_cards_on_stack_resolution() {
    let setup0 = custom_deck(0, vec![("Divination", "Sorcery", "{2}{U}")]);
    let setup1 = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let p0 = solo.seats[0];
    let p1 = solo.seats[1];

    setup_active_seat_with_lands(&mut solo, p0, 3);
    let div_id = ensure_card_in_hand(&mut solo, "Divination");

    let view_hb = solo.view().unwrap().snapshot.unwrap();
    let hand_before = array(&view_hb["hand"]);
    let hand_count_before = hand_before.len();

    // Cast Divination
    solo.act(Action::Cast {
        card: div_id,
        target: String::new(),
    })
    .unwrap();
    let snap_cast = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        array(&snap_cast["stack"]).len(),
        1,
        "Divination is on stack"
    );

    // Both pass priority -> resolves!
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();

    // Now resolving -> resolve to Graveyard
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    let snap_after = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        array(&snap_after["stack"]).len(),
        0,
        "Stack is empty after resolution"
    );
    let hand_count_after = array(&snap_after["hand"]).len();
    assert_eq!(
        hand_count_after,
        hand_count_before - 1 + 2,
        "Divination automatically draws 2 cards on resolution!"
    );
}

#[test]
fn rules_automation_soul_warden_triggers_and_gains_life_on_creature_etb() {
    let setup0 = custom_deck(
        0,
        vec![
            ("Soul Warden", "Creature", "{W}"),
            ("Elvish Visionary", "Creature", "{1}{G}"),
        ],
    );
    let setup1 = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let p0 = solo.seats[0];
    let p1 = solo.seats[1];

    setup_active_seat_with_lands(&mut solo, p0, 2);
    let warden_id = ensure_card_in_hand(&mut solo, "Soul Warden");
    let visionary_id = ensure_card_in_hand(&mut solo, "Elvish Visionary");

    // Place Soul Warden on battlefield
    solo.act(Action::Place {
        cards: vec![warden_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    let snap_p0 = solo.view().unwrap().snapshot.unwrap();
    let life_before = array(&snap_p0["players"])[0]["life"].as_i64().unwrap();
    assert_eq!(life_before, 40);

    // Another creature enters the battlefield (cast Elvish Visionary)
    solo.act(Action::Cast {
        card: visionary_id,
        target: String::new(),
    })
    .unwrap();

    // Pass priority and resolve creature to Battlefield
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    let snap_pre_res = solo.view().unwrap().snapshot.unwrap();
    if snap_pre_res["resolving"].as_bool().unwrap_or(false) {
        let active = solo.game.active.unwrap();
        solo.switch(active).unwrap();
        solo.act(Action::Resolve {
            to: To::Battlefield,
            countered: false,
        })
        .unwrap();
    }

    // Check stack: Soul Warden trigger was automatically placed on the stack!
    let snap_triggered = solo.view().unwrap().snapshot.unwrap();
    let stack_items = array(&snap_triggered["stack"]);
    assert!(
        stack_items.iter().any(|item| item["name"]
            .as_str()
            .unwrap()
            .contains("Custode dell'Anima")
            || item["name"].as_str().unwrap().contains("Soul Warden")),
        "Soul Warden trigger must be on the stack!"
    );

    // Pass and resolve the trigger
    if !snap_triggered["resolving"].as_bool().unwrap_or(false) {
        if let Some(prio_str) = snap_triggered["priority"].as_str() {
            let prio = Id::parse_str(prio_str).unwrap();
            solo.switch(prio).unwrap();
            solo.act(Action::Pass).unwrap();
            let other = if prio == p0 { p1 } else { p0 };
            solo.switch(other).unwrap();
            solo.act(Action::Pass).unwrap();
        }
    }
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // Verify controller gained 1 life!
    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let life_after = array(&snap_after["players"])[0]["life"].as_i64().unwrap();
    assert_eq!(
        life_after, 41,
        "Soul Warden automatically increases life by 1 on creature ETB!"
    );
}

#[test]
fn rules_automation_mulldrifter_etb_draws_two_cards() {
    let setup0 = custom_deck(0, vec![("Mulldrifter", "Creature", "{4}{U}")]);
    let setup1 = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let p0 = solo.seats[0];
    let p1 = solo.seats[1];

    setup_active_seat_with_lands(&mut solo, p0, 5);
    let mulldrifter_id = ensure_card_in_hand(&mut solo, "Mulldrifter");

    let hand_len_before = array(&solo.view().unwrap().snapshot.unwrap()["hand"]).len();

    // Cast Mulldrifter
    solo.act(Action::Cast {
        card: mulldrifter_id,
        target: String::new(),
    })
    .unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();

    // Resolve Mulldrifter to Battlefield
    solo.act(Action::Resolve {
        to: To::Battlefield,
        countered: false,
    })
    .unwrap();

    // Verify ETB trigger is automatically on stack!
    let snap_stack = solo.view().unwrap().snapshot.unwrap();
    let stack_items = array(&snap_stack["stack"]);
    assert!(
        stack_items
            .iter()
            .any(|s| s["name"].as_str().unwrap().contains("Mulldrifter")),
        "Mulldrifter ETB trigger is on stack"
    );

    // Pass and resolve the ETB trigger
    if !snap_stack["resolving"].as_bool().unwrap_or(false) {
        if let Some(prio_str) = snap_stack["priority"].as_str() {
            let prio = Id::parse_str(prio_str).unwrap();
            solo.switch(prio).unwrap();
            solo.act(Action::Pass).unwrap();
            let other = if prio == p0 { p1 } else { p0 };
            solo.switch(other).unwrap();
            solo.act(Action::Pass).unwrap();
        }
    }
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let hand_len_after = array(&snap_after["hand"]).len();
    assert_eq!(
        hand_len_after,
        hand_len_before - 1 + 2,
        "Mulldrifter ETB trigger automatically draws 2 cards!"
    );
}

#[test]
fn rules_automation_lightning_bolt_deals_damage_to_opponent() {
    let setup0 = custom_deck(0, vec![("Lightning Bolt", "Instant", "{R}")]);
    let setup1 = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let p0 = solo.seats[0];
    let p1 = solo.seats[1];

    setup_active_seat_with_lands(&mut solo, p0, 1);
    let bolt_id = ensure_card_in_hand(&mut solo, "Lightning Bolt");

    let opp_name = "Player 1".to_string();
    solo.act(Action::Cast {
        card: bolt_id,
        target: opp_name.clone(),
    })
    .unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();

    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    let snap = solo.view().unwrap().snapshot.unwrap();
    let p1_entry = array(&snap["players"])
        .iter()
        .find(|p| p["name"] == opp_name)
        .unwrap();
    assert_eq!(
        p1_entry["life"].as_i64().unwrap(),
        37,
        "Lightning Bolt deals 3 damage to target player on resolution!"
    );
}

#[test]
fn rules_automation_sol_ring_adds_two_colorless_mana() {
    let setup0 = custom_deck(0, vec![("Sol Ring", "Artifact", "{1}")]);
    let setup1 = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let p0 = solo.seats[0];
    solo.switch(p0).unwrap();

    let sol_ring_id = ensure_card_in_hand(&mut solo, "Sol Ring");
    advance_to_main(&mut solo);
    solo.switch(p0).unwrap();

    solo.act(Action::Place {
        cards: vec![sol_ring_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Activate mana ability of Sol Ring
    solo.act(Action::ActivateMana { card: sol_ring_id })
        .unwrap();

    let snap = solo.view().unwrap().snapshot.unwrap();
    let player = &array(&snap["players"])[0];
    assert_eq!(
        player["mana_pool"]["colorless"].as_i64().unwrap(),
        2,
        "Sol Ring adds 2 colorless mana to mana pool!"
    );
}

#[test]
fn rules_automation_state_based_actions_cr704_player_loss_at_zero_life() {
    let setup0 = custom_deck(0, vec![]);
    let setup1 = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[0]).unwrap();

    advance_to_main(&mut solo);

    // Player 1 loses 40 life -> triggers immediate CR 704.5a State-Based Action!
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Life { delta: -40 }).unwrap();

    let snap = solo.view().unwrap().snapshot.unwrap();
    let p1 = array(&snap["players"])
        .iter()
        .find(|p| p["name"] == "Player 1")
        .unwrap();
    assert!(
        p1["conceded"].as_bool().unwrap(),
        "CR 704.5a: Player with 0 life is eliminated by State-Based Actions"
    );
    assert_eq!(
        snap["stage"], "finished",
        "Game concludes with victory for remaining player!"
    );
}

#[test]
fn rules_automation_rhystic_study_opponent_pays_one_no_draw() {
    let setup0 = custom_deck(0, vec![("Rhystic Study", "Enchantment", "{2}{U}")]);
    let setup1 = custom_deck(1, vec![("Opt", "Instant", "{U}")]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let p0 = solo.seats[0];
    let p1 = solo.seats[1];

    setup_active_seat_with_lands(&mut solo, p0, 3);

    let study_id = ensure_card_in_hand(&mut solo, "Rhystic Study");
    solo.act(Action::Place {
        cards: vec![study_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Give Player 1 two lands
    solo.switch(p1).unwrap();
    solo.act(Action::Search).unwrap();
    let lib_snap1 = solo.view().unwrap().snapshot.unwrap();
    let land_ids1: Vec<Id> = array(&lib_snap1["private_library"])
        .iter()
        .filter(|c| {
            c["info"]["type_line"]
                .as_str()
                .unwrap_or("")
                .contains("Land")
        })
        .take(2)
        .map(|c| id(&c["id"]))
        .collect();
    solo.act(Action::Move {
        cards: land_ids1,
        to: To::Battlefield,
        shuffle: false,
    })
    .unwrap();
    solo.act(Action::CloseLibrary).unwrap();
    let opt_id = ensure_card_in_hand(&mut solo, "Opt");

    // p0 has priority. p0 passes priority to p1!
    solo.switch(p0).unwrap();
    solo.act(Action::Pass).unwrap();

    // Now p1 has priority and casts Opt (an Instant!)
    solo.switch(p1).unwrap();
    solo.act(Action::Cast {
        card: opt_id,
        target: String::new(),
    })
    .unwrap();

    // Verify Rhystic Study trigger is placed on the stack!
    let snap_stack = solo.view().unwrap().snapshot.unwrap();
    let stack_items = array(&snap_stack["stack"]);
    assert!(
        stack_items.iter().any(|s| {
            let n = s["name"].as_str().unwrap();
            n.contains("Studio Ristico") || n.contains("Rhystic Study")
        }),
        "Rhystic Study trigger placed on stack"
    );

    // Pass priority to resolve the trigger
    if !snap_stack["resolving"].as_bool().unwrap_or(false) {
        if let Some(prio_str) = snap_stack["priority"].as_str() {
            let prio = Id::parse_str(prio_str).unwrap();
            solo.switch(prio).unwrap();
            solo.act(Action::Pass).unwrap();
            let other = if prio == p0 { p1 } else { p0 };
            solo.switch(other).unwrap();
            solo.act(Action::Pass).unwrap();
        }
    }
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // Decision prompt created for P1 (pay 1 or decline)
    let snap_prompt = solo.view().unwrap().snapshot.unwrap();
    let decision = &snap_prompt["pending_decision"];
    assert!(decision.is_object(), "Pending decision must be present");
    assert_eq!(
        decision["player"].as_str().unwrap(),
        p1.to_string(),
        "Decision must belong to P1 (spell caster)"
    );
    let dec_id = Id::parse_str(decision["id"].as_str().unwrap()).unwrap();

    solo.switch(p0).unwrap();
    let p0_hand_before = array(&solo.view().unwrap().snapshot.unwrap()["hand"]).len();

    // P1 chooses to pay {1}
    solo.switch(p1).unwrap();
    solo.act(Action::DecisionChoice {
        decision_id: dec_id,
        choice: "pay_1".into(),
    })
    .unwrap();

    // Verify decision is resolved and P0 did NOT draw a card
    let snap_after = solo.view().unwrap().snapshot.unwrap();
    assert!(snap_after["pending_decision"].is_null(), "Decision cleared");
    solo.switch(p0).unwrap();
    let p0_hand_after = array(&solo.view().unwrap().snapshot.unwrap()["hand"]).len();
    assert_eq!(
        p0_hand_after, p0_hand_before,
        "When opponent pays 1, Rhystic Study does not draw"
    );
}

#[test]
fn rules_automation_rhystic_study_opponent_declines_controller_draws_card() {
    let setup0 = custom_deck(0, vec![("Rhystic Study", "Enchantment", "{2}{U}")]);
    let setup1 = custom_deck(1, vec![("Opt", "Instant", "{U}")]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let p0 = solo.seats[0];
    let p1 = solo.seats[1];

    setup_active_seat_with_lands(&mut solo, p0, 3);

    let study_id = ensure_card_in_hand(&mut solo, "Rhystic Study");
    solo.act(Action::Place {
        cards: vec![study_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Give Player 1 one land
    solo.switch(p1).unwrap();
    solo.act(Action::Search).unwrap();
    let lib_snap1 = solo.view().unwrap().snapshot.unwrap();
    let land_ids1: Vec<Id> = array(&lib_snap1["private_library"])
        .iter()
        .filter(|c| {
            c["info"]["type_line"]
                .as_str()
                .unwrap_or("")
                .contains("Land")
        })
        .take(1)
        .map(|c| id(&c["id"]))
        .collect();
    solo.act(Action::Move {
        cards: land_ids1,
        to: To::Battlefield,
        shuffle: false,
    })
    .unwrap();
    solo.act(Action::CloseLibrary).unwrap();
    let opt_id = ensure_card_in_hand(&mut solo, "Opt");

    // p0 passes priority to p1!
    solo.switch(p0).unwrap();
    solo.act(Action::Pass).unwrap();

    // Player 1 casts Opt
    solo.switch(p1).unwrap();
    solo.act(Action::Cast {
        card: opt_id,
        target: String::new(),
    })
    .unwrap();

    // Pass and resolve trigger
    let snap_stack = solo.view().unwrap().snapshot.unwrap();
    if !snap_stack["resolving"].as_bool().unwrap_or(false) {
        if let Some(prio_str) = snap_stack["priority"].as_str() {
            let prio = Id::parse_str(prio_str).unwrap();
            solo.switch(prio).unwrap();
            solo.act(Action::Pass).unwrap();
            let other = if prio == p0 { p1 } else { p0 };
            solo.switch(other).unwrap();
            solo.act(Action::Pass).unwrap();
        }
    }
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // P1 receives prompt and declines to pay
    let snap_prompt1 = solo.view().unwrap().snapshot.unwrap();
    let dec_id1 = Id::parse_str(snap_prompt1["pending_decision"]["id"].as_str().unwrap()).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::DecisionChoice {
        decision_id: dec_id1,
        choice: "decline".into(),
    })
    .unwrap();

    // Now P0 receives prompt whether to draw!
    let snap_prompt2 = solo.view().unwrap().snapshot.unwrap();
    let decision2 = &snap_prompt2["pending_decision"];
    assert!(decision2.is_object());
    assert_eq!(
        decision2["player"].as_str().unwrap(),
        p0.to_string(),
        "Decision must belong to P0 (controller)"
    );
    let dec_id2 = Id::parse_str(decision2["id"].as_str().unwrap()).unwrap();

    solo.switch(p0).unwrap();
    let p0_hand_before = array(&solo.view().unwrap().snapshot.unwrap()["hand"]).len();

    // P0 chooses to draw!
    solo.act(Action::DecisionChoice {
        decision_id: dec_id2,
        choice: "draw".into(),
    })
    .unwrap();

    let snap_final = solo.view().unwrap().snapshot.unwrap();
    assert!(snap_final["pending_decision"].is_null());
    let p0_hand_after = array(&snap_final["hand"]).len();
    assert_eq!(
        p0_hand_after,
        p0_hand_before + 1,
        "Rhystic Study controller draws 1 card!"
    );
}

#[test]
fn rules_automation_planeswalker_ajani_plus_one_gains_life_and_timing_restrictions() {
    let setup0 = custom_deck(
        0,
        vec![(
            "Ajani, the Greathearted",
            "Legendary Planeswalker — Ajani",
            "{2}{G}{W}",
        )],
    );
    let setup1 = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let p0 = solo.seats[0];
    setup_active_seat_with_lands(&mut solo, p0, 4);
    let ajani_hand_id = ensure_card_in_hand(&mut solo, "Ajani, the Greathearted");
    solo.switch(p0).unwrap();

    // Place Ajani on battlefield
    solo.act(Action::Place {
        cards: vec![ajani_hand_id],
        position: Position { x: 100, y: 100 },
        pile: false,
    })
    .unwrap();

    // Verify Ajani enters with starting loyalty 5 (CR 306.5b)
    let snap_bf = solo.view().unwrap().snapshot.unwrap();
    let ajani_card = array(&snap_bf["battlefield"])
        .into_iter()
        .find(|c| c["id"] == ajani_hand_id.to_string())
        .unwrap();
    assert_eq!(
        ajani_card["counters"]["loyalty"].as_i64().unwrap(),
        5,
        "Ajani enters battlefield with 5 loyalty counters"
    );

    let p_life_before = array(&snap_bf["players"])[0]["life"].as_i64().unwrap();

    // Activate +1 ability: You gain 3 life (CR 606.4: cost adds 1 loyalty counter)
    solo.act(Action::ActivateLoyalty {
        card: ajani_hand_id,
        ability_index: 0,
        target: None,
    })
    .unwrap();

    // Cost paid immediately: loyalty becomes 6
    let snap_cost = solo.view().unwrap().snapshot.unwrap();
    let ajani_cost = array(&snap_cost["battlefield"])
        .into_iter()
        .find(|c| c["id"] == ajani_hand_id.to_string())
        .unwrap();
    assert_eq!(
        ajani_cost["counters"]["loyalty"].as_i64().unwrap(),
        6,
        "Loyalty becomes 6 immediately upon activation (+1 cost)"
    );

    // Ability is on the stack
    assert_eq!(
        array(&snap_cost["stack"]).len(),
        1,
        "Loyalty ability must be put on the stack (CR 606.1)"
    );

    // CR 606.3: Attempting a second loyalty activation this turn must be rejected!
    let illegal_second = solo.act(Action::ActivateLoyalty {
        card: ajani_hand_id,
        ability_index: 0,
        target: None,
    });
    assert!(
        illegal_second.is_err(),
        "CR 606.3: Second loyalty activation in the same turn must be rejected!"
    );

    // Pass and resolve the ability
    let other = solo.seats[1];
    solo.act(Action::Pass).unwrap();
    solo.switch(other).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // Controller gains 3 life!
    let snap_res = solo.view().unwrap().snapshot.unwrap();
    let p_life_after = array(&snap_res["players"])[0]["life"].as_i64().unwrap();
    assert_eq!(
        p_life_after,
        p_life_before + 3,
        "+1 resolution causes controller to gain 3 life"
    );
}

#[test]
fn rules_automation_planeswalker_ajani_minus_two_buffs_creatures_and_other_planeswalkers() {
    let setup0 = custom_deck(
        0,
        vec![
            (
                "Ajani, the Greathearted",
                "Legendary Planeswalker — Ajani",
                "{2}{G}{W}",
            ),
            ("Llanowar Elves", "Creature — Elf Druid", "{G}"),
        ],
    );
    let setup1 = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[0]).unwrap();

    let p0 = solo.seats[0];
    setup_active_seat_with_lands(&mut solo, p0, 4);

    let ajani_id = ensure_card_in_hand(&mut solo, "Ajani, the Greathearted");
    let elves_id = ensure_card_in_hand(&mut solo, "Llanowar Elves");
    solo.switch(p0).unwrap();

    // Place both Ajani and Llanowar Elves on the battlefield
    solo.act(Action::Place {
        cards: vec![ajani_id, elves_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Activate -2 ability: removes 2 loyalty counters as cost
    solo.act(Action::ActivateLoyalty {
        card: ajani_id,
        ability_index: 1,
        target: None,
    })
    .unwrap();

    let snap_cost = solo.view().unwrap().snapshot.unwrap();
    let ajani_cost = array(&snap_cost["battlefield"])
        .into_iter()
        .find(|c| c["id"] == ajani_id.to_string())
        .unwrap();
    assert_eq!(
        ajani_cost["counters"]["loyalty"].as_i64().unwrap(),
        3,
        "Loyalty drops from 5 to 3 (-2 cost)"
    );

    // Pass and resolve -2
    solo.act(Action::Pass).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // Verify Llanowar Elves received a +1/+1 counter!
    let snap_res = solo.view().unwrap().snapshot.unwrap();
    let elves_card = array(&snap_res["battlefield"])
        .into_iter()
        .find(|c| c["id"] == elves_id.to_string())
        .unwrap();
    assert_eq!(
        elves_card["counters"]["+1/+1"].as_i64().unwrap(),
        1,
        "Ajani -2 gives +1/+1 counter to each creature controlled"
    );
}

#[test]
fn rules_automation_planeswalker_vigilance_and_zero_loyalty_sba_cr704_5i() {
    let setup0 = custom_deck(
        0,
        vec![
            (
                "Ajani, the Greathearted",
                "Legendary Planeswalker — Ajani",
                "{2}{G}{W}",
            ),
            ("Llanowar Elves", "Creature — Elf Druid", "{G}"),
        ],
    );
    let setup1 = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[0]).unwrap();

    let p0 = solo.seats[0];
    solo.switch(p0).unwrap();
    solo.act(Action::AutoPass { enabled: false }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::AutoPass { enabled: false }).unwrap();
    solo.switch(p0).unwrap();

    let ajani_id = ensure_card_in_hand(&mut solo, "Ajani, the Greathearted");
    let elves_id = ensure_card_in_hand(&mut solo, "Llanowar Elves");
    advance_to_main(&mut solo);
    solo.switch(p0).unwrap();

    solo.act(Action::Place {
        cards: vec![ajani_id, elves_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Disable auto-pass so combat phase is not automatically passed
    solo.act(Action::AutoPass { enabled: false }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::AutoPass { enabled: false }).unwrap();
    solo.switch(p0).unwrap();

    // Advance until p0 is active and in combat phase
    for _ in 0..20 {
        let snap = solo.view().unwrap().snapshot.unwrap();
        if id(&snap["active"]) == p0 && snap["phase"] == "combat" {
            break;
        }
        let act = id(&snap["active"]);
        solo.switch(act).unwrap();
        let _ = solo.act(Action::Advance);
    }
    let snap_phase = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap_phase["phase"], "combat");
    assert_eq!(id(&snap_phase["active"]), p0);

    solo.switch(p0).unwrap();
    let opp_id = solo.seats[1];
    solo.act(Action::Attack {
        cards: vec![elves_id],
        player: Some(opp_id),
    })
    .unwrap();

    // CR 702.20 / Ajani static: Creatures you control have vigilance -> attacking does NOT tap the creature!
    let snap_combat = solo.view().unwrap().snapshot.unwrap();
    let attacking_elves = array(&snap_combat["battlefield"])
        .into_iter()
        .find(|c| c["id"] == elves_id.to_string())
        .unwrap();
    assert_eq!(
        attacking_elves["tapped"].as_bool().unwrap(),
        false,
        "Creatures attack without tapping due to Ajani's vigilance static ability (CR 702.20)"
    );

    // Test CR 704.5i: If Ajani's loyalty drops to 0 or less, SBA puts it into graveyard
    solo.act(Action::Counter {
        cards: vec![ajani_id],
        name: "loyalty".into(),
        delta: -5,
    })
    .unwrap();
    solo.act(Action::Life { delta: 1 }).unwrap(); // triggers check_state_based_actions()

    let snap_sba = solo.view().unwrap().snapshot.unwrap();
    let ajani_on_bf = array(&snap_sba["battlefield"])
        .into_iter()
        .any(|c| c["id"] == ajani_id.to_string());
    assert!(
        !ajani_on_bf,
        "CR 704.5i: Planeswalker with 0 loyalty must leave the battlefield"
    );
    let ajani_in_gy = array(&snap_sba["public_zones"])
        .into_iter()
        .any(|c| c["id"] == ajani_id.to_string() && c["zone"] == "graveyard");
    assert!(
        ajani_in_gy,
        "CR 704.5i: Planeswalker is placed into owner's graveyard"
    );
}

#[test]
fn rules_automation_identity_ajani_greathearted_vs_ajani_unrelenting_differentiation() {
    let setup0 = custom_deck(
        0,
        vec![
            (
                "Ajani, the Greathearted",
                "Legendary Planeswalker — Ajani",
                "{2}{G}{W}",
            ),
            (
                "Ajani Unrelenting",
                "Legendary Planeswalker — Ajani",
                "{2}{R}{W}",
            ),
            (
                "Ajani Goldmane",
                "Legendary Planeswalker — Ajani",
                "{2}{W}{W}",
            ),
            ("Grizzly Bears", "Creature — Bear", "{1}{G}"),
        ],
    );
    let setup1 = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[0]).unwrap();

    let p0 = solo.seats[0];
    solo.act(Action::AutoPass { enabled: false }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::AutoPass { enabled: false }).unwrap();
    solo.switch(p0).unwrap();

    let ajani_gh_id = ensure_card_in_hand(&mut solo, "Ajani, the Greathearted");
    let ajani_un_id = ensure_card_in_hand(&mut solo, "Ajani Unrelenting");
    let ajani_gm_id = ensure_card_in_hand(&mut solo, "Ajani Goldmane");
    let bears_id = ensure_card_in_hand(&mut solo, "Grizzly Bears");

    // Advance turns until p0 is active and in main phase
    for _ in 0..20 {
        let snap = solo.view().unwrap().snapshot.unwrap();
        if id(&snap["active"]) == p0 && (snap["phase"] == "main" || snap["phase"] == "second_main")
        {
            break;
        }
        let act = id(&snap["active"]);
        solo.switch(act).unwrap();
        let _ = solo.act(Action::Advance);
    }
    solo.switch(p0).unwrap();

    // Place all onto battlefield
    solo.act(Action::Place {
        cards: vec![ajani_gh_id, ajani_un_id, ajani_gm_id, bears_id],
        position: Position { x: 100, y: 100 },
        pile: false,
    })
    .unwrap();

    let snap = solo.view().unwrap().snapshot.unwrap();
    let bf = array(&snap["battlefield"]);

    // 1. Verify Ajani, the Greathearted
    let c_gh = bf
        .iter()
        .find(|c| c["id"] == ajani_gh_id.to_string())
        .unwrap();
    assert_eq!(
        c_gh["counters"]["loyalty"].as_i64().unwrap(),
        5,
        "Ajani, the Greathearted starts at 5 loyalty"
    );
    assert_eq!(
        c_gh["info"]["loyalty_abilities"].as_array().unwrap().len(),
        2,
        "Ajani, the Greathearted has exactly 2 loyalty abilities (+1 and -2)"
    );
    assert_eq!(c_gh["info"]["rules_supported"].as_bool().unwrap(), true);

    // 2. Verify Ajani Unrelenting (Reality Fracture)
    let c_un = bf
        .iter()
        .find(|c| c["id"] == ajani_un_id.to_string())
        .unwrap();
    assert_eq!(
        c_un["counters"]["loyalty"].as_i64().unwrap(),
        4,
        "Ajani Unrelenting starts at 4 loyalty"
    );
    assert_eq!(
        c_un["info"]["loyalty_abilities"].as_array().unwrap().len(),
        3,
        "Ajani Unrelenting has exactly 3 loyalty abilities (+1, -2, -3)"
    );
    assert_eq!(c_un["info"]["rules_supported"].as_bool().unwrap(), true);
    let abilities_un = c_un["info"]["loyalty_abilities"].as_array().unwrap();
    assert_eq!(abilities_un[0]["cost"].as_i64().unwrap(), 1);
    assert_eq!(abilities_un[1]["cost"].as_i64().unwrap(), -2);
    assert_eq!(abilities_un[2]["cost"].as_i64().unwrap(), -3);

    // 3. Verify uncataloged Ajani Goldmane
    let c_gm = bf
        .iter()
        .find(|c| c["id"] == ajani_gm_id.to_string())
        .unwrap();
    assert_eq!(
        c_gm["info"]["rules_supported"].as_bool().unwrap(),
        false,
        "Uncataloged planeswalkers must not receive guessed abilities"
    );
    assert!(
        c_gm["info"]["loyalty_abilities"]
            .as_array()
            .unwrap()
            .is_empty(),
        "Uncataloged planeswalker has empty loyalty abilities"
    );

    // 4. Test Ajani Unrelenting +1 activation: creates Cadet 2/2 token and buffs Grizzly Bears
    solo.act(Action::ActivateLoyalty {
        card: ajani_un_id,
        ability_index: 0,
        target: None,
    })
    .unwrap();

    // Stack now contains Cadet trigger (on top) and +1 loyalty ability (underneath)
    // Both pass priority to resolve Cadet trigger
    solo.act(Action::Pass).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // Both pass priority to resolve +1 loyalty ability
    solo.act(Action::Pass).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let bf_after = array(&snap_after["battlefield"]);
    let has_cadet = bf_after.iter().any(|c| c["info"]["name"] == "Cadet 2/2");
    assert!(
        has_cadet,
        "Ajani Unrelenting triggered ability created a 2/2 Cadet token on loyalty activation"
    );

    let bears_after = bf_after
        .iter()
        .find(|c| c["id"] == bears_id.to_string())
        .unwrap();
    assert_eq!(
        bears_after["counters"]["+1/+0"].as_i64().unwrap(),
        1,
        "Grizzly Bears received +1/+0 from Ajani Unrelenting +1"
    );
}

#[test]
fn combat_persistent_blocked_state_sacrificed_blocker_cr509_1h() {
    let setup0 = custom_deck(
        0,
        vec![
            ("Colossal Dreadmaw", "Creature — Dinosaur", "{4}{G}{G}"), // 6/6 WITHOUT trample for this test
        ],
    );
    let setup1 = custom_deck(
        1,
        vec![
            ("Doomed Traveler", "Creature — Human Soldier", "{W}"), // 1/1 blocker
        ],
    );
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[0]).unwrap();

    let p0 = solo.seats[0];
    let p1 = solo.seats[1];
    solo.act(Action::AutoPass { enabled: false }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::AutoPass { enabled: false }).unwrap();
    solo.switch(p0).unwrap();

    let attacker_id = ensure_card_in_hand(&mut solo, "Colossal Dreadmaw");
    solo.switch(p1).unwrap();
    let blocker_id = ensure_card_in_hand(&mut solo, "Doomed Traveler");

    // Put both on battlefield
    solo.switch(p0).unwrap();
    advance_to_main(&mut solo);
    solo.switch(p0).unwrap();
    solo.act(Action::Place {
        cards: vec![attacker_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Place {
        cards: vec![blocker_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Advance turns until p0 is active and in combat
    for _ in 0..20 {
        let snap = solo.view().unwrap().snapshot.unwrap();
        if id(&snap["active"]) == p0 && snap["phase"] == "combat" {
            break;
        }
        let act = id(&snap["active"]);
        solo.switch(act).unwrap();
        let _ = solo.act(Action::Advance);
    }
    solo.switch(p0).unwrap();

    // 1. Declare attacker
    solo.act(Action::Attack {
        cards: vec![attacker_id],
        player: Some(p1),
    })
    .unwrap();

    // 2. Defender declares 1/1 as blocker
    solo.switch(p1).unwrap();
    solo.act(Action::Block {
        cards: vec![blocker_id],
        attacker: Some(attacker_id),
    })
    .unwrap();

    // Check attacker is marked blocked (CR 509.1h)
    let snap_block = solo.view().unwrap().snapshot.unwrap();
    let att_card = array(&snap_block["battlefield"])
        .into_iter()
        .find(|c| c["id"] == attacker_id.to_string())
        .unwrap();
    assert_eq!(
        att_card["blocked"].as_bool().unwrap(),
        true,
        "Attacker must be marked blocked (CR 509.1h)"
    );

    // 3. Defender sacrifices the 1/1 blocker before damage (leaves battlefield into graveyard)
    solo.act(Action::Move {
        cards: vec![blocker_id],
        to: To::Graveyard,
        shuffle: false,
    })
    .unwrap();

    // Verify blocker is now in graveyard
    let snap_sac = solo.view().unwrap().snapshot.unwrap();
    let blocker_on_bf = array(&snap_sac["battlefield"])
        .into_iter()
        .any(|c| c["id"] == blocker_id.to_string());
    assert!(
        !blocker_on_bf,
        "Blocker has left the battlefield before combat damage"
    );

    // Attacker remains blocked (CR 509.1h)
    let att_still_blocked = array(&snap_sac["battlefield"])
        .into_iter()
        .find(|c| c["id"] == attacker_id.to_string())
        .unwrap();
    assert_eq!(
        att_still_blocked["blocked"].as_bool().unwrap(),
        true,
        "CR 509.1h: Attacker remains blocked even after blocker leaves battlefield"
    );

    // Resolve any triggers on stack (e.g. Doomed Traveler death trigger)
    while !array(&solo.view().unwrap().snapshot.unwrap()["stack"]).is_empty() {
        solo.switch(p0).unwrap();
        let _ = solo.act(Action::Pass);
        solo.switch(p1).unwrap();
        let _ = solo.act(Action::Pass);
        solo.switch(p0).unwrap();
        let _ = solo.act(Action::Resolve {
            to: To::Graveyard,
            countered: false,
        });
    }

    // 4. Advance combat to SecondMain to trigger resolve_combat_damage()
    solo.switch(p0).unwrap();
    solo.act(Action::Advance).unwrap();

    // 5. CR 510.1c: Attacker was blocked, but no creatures remain blocking it -> assigns 0 damage to player!
    let snap_damage = solo.view().unwrap().snapshot.unwrap();
    let p1_life = array(&snap_damage["players"])
        .into_iter()
        .find(|s| s["id"] == p1.to_string())
        .unwrap()["life"]
        .as_i64()
        .unwrap();
    assert_eq!(p1_life, 40, "CR 510.1c: Non-trample blocked attacker whose blocker was removed deals 0 damage to defending player (life remains 40)");
}

#[test]
fn combat_trample_with_removed_blocker_cr702_19c() {
    let setup0 = custom_deck(
        0,
        vec![("Colossal Dreadmaw", "Creature — Dinosaur", "{4}{G}{G}")],
    );
    let setup1 = custom_deck(
        1,
        vec![("Doomed Traveler", "Creature — Human Soldier", "{W}")],
    );
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[0]).unwrap();

    let p0 = solo.seats[0];
    let p1 = solo.seats[1];
    solo.act(Action::AutoPass { enabled: false }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::AutoPass { enabled: false }).unwrap();
    solo.switch(p0).unwrap();

    let attacker_id = ensure_card_in_hand(&mut solo, "Colossal Dreadmaw");
    solo.switch(p1).unwrap();
    let blocker_id = ensure_card_in_hand(&mut solo, "Doomed Traveler");

    solo.switch(p0).unwrap();
    advance_to_main(&mut solo);
    solo.switch(p0).unwrap();
    solo.act(Action::Place {
        cards: vec![attacker_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();
    // Give attacker trample counter so has_trample() is explicitly true
    solo.act(Action::Counter {
        cards: vec![attacker_id],
        name: "trample".into(),
        delta: 1,
    })
    .unwrap();

    solo.switch(p1).unwrap();
    solo.act(Action::Place {
        cards: vec![blocker_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Advance turns until p0 is active and in combat
    for _ in 0..20 {
        let snap = solo.view().unwrap().snapshot.unwrap();
        if id(&snap["active"]) == p0 && snap["phase"] == "combat" {
            break;
        }
        let act = id(&snap["active"]);
        solo.switch(act).unwrap();
        let _ = solo.act(Action::Advance);
    }
    solo.switch(p0).unwrap();

    // Declare attack & block
    solo.act(Action::Attack {
        cards: vec![attacker_id],
        player: Some(p1),
    })
    .unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Block {
        cards: vec![blocker_id],
        attacker: Some(attacker_id),
    })
    .unwrap();

    // Blocker sacrificed before damage
    solo.act(Action::Move {
        cards: vec![blocker_id],
        to: To::Graveyard,
        shuffle: false,
    })
    .unwrap();

    // Resolve any triggers on stack (e.g. Doomed Traveler death trigger)
    while !array(&solo.view().unwrap().snapshot.unwrap()["stack"]).is_empty() {
        solo.switch(p0).unwrap();
        let _ = solo.act(Action::Pass);
        solo.switch(p1).unwrap();
        let _ = solo.act(Action::Pass);
        solo.switch(p0).unwrap();
        let _ = solo.act(Action::Resolve {
            to: To::Graveyard,
            countered: false,
        });
    }

    // Advance combat to SecondMain to resolve combat damage
    solo.switch(p0).unwrap();
    solo.act(Action::Advance).unwrap();

    // CR 702.19c: With trample, all 2 (base power in custom_deck is 2) damage carries over to defending player!
    let snap_dmg = solo.view().unwrap().snapshot.unwrap();
    let p1_life = array(&snap_dmg["players"])
        .into_iter()
        .find(|s| s["id"] == p1.to_string())
        .unwrap()["life"]
        .as_i64()
        .unwrap();
    assert_eq!(p1_life, 38, "CR 702.19c: Blocked attacker with trample whose blocker was removed assigns full combat damage (2) to defending player (40 -> 38)");
}

#[test]
fn rules_automation_apnap_trigger_ordering_cr603_3b() {
    let active = Id::new_v4();
    let inactive = Id::new_v4();

    let trig_ap = crate::duels::rules::TriggeredAbility::new(
        Id::new_v4(),
        "AP Trigger".into(),
        active,
        crate::duels::rules::TriggerCondition::WhenEntersBattlefield,
        "Active player trigger".into(),
        vec![crate::duels::rules::Effect::DrawCards { count: 1 }],
    );

    let trig_nap = crate::duels::rules::TriggeredAbility::new(
        Id::new_v4(),
        "NAP Trigger".into(),
        inactive,
        crate::duels::rules::TriggerCondition::WheneverAnotherCreatureEnters,
        "Non-active player trigger".into(),
        vec![crate::duels::rules::Effect::GainLife { amount: 3 }],
    );

    let turn_order = vec![active, inactive];
    let sorted = crate::duels::rules::sort_triggers_apnap(
        vec![trig_nap.clone(), trig_ap.clone()],
        active,
        &turn_order,
    );

    // CR 603.3b: AP trigger must be first in list so when pushed to stack, NAP is on top and resolves first
    assert_eq!(
        sorted[0].controller, active,
        "CR 603.3b APNAP: Active player triggers go onto stack first"
    );
    assert_eq!(
        sorted[1].controller, inactive,
        "CR 603.3b APNAP: Non-active player triggers go onto stack second (on top)"
    );
}

#[test]
fn rules_automation_sba_counter_annihilation_cr704_5q() {
    let mut solo =
        Solo::start(vec![custom_deck(0, vec![]), custom_deck(1, vec![])], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[0]).unwrap();

    let snap = solo.view().unwrap().snapshot.unwrap();
    let card_id = id(&array(&snap["hand"])[0]["id"]);

    // Place on battlefield
    solo.act(Action::Place {
        cards: vec![card_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Add three +1/+1 counters and two -1/-1 counters
    solo.act(Action::Counter {
        cards: vec![card_id],
        name: "+1/+1".into(),
        delta: 3,
    })
    .unwrap();
    solo.act(Action::Counter {
        cards: vec![card_id],
        name: "-1/-1".into(),
        delta: 2,
    })
    .unwrap();

    // Trigger SBA check by calling correction
    solo.act(Action::Correction).unwrap();

    // Inspect counters: 2 of each should cancel, leaving one +1/+1 and zero -1/-1
    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let bfield = array(&snap_after["battlefield"]);
    let c = bfield
        .into_iter()
        .find(|card| id(&card["id"]) == card_id)
        .unwrap();
    let plus_count = c["counters"]["+1/+1"].as_i64().unwrap_or(0);
    let minus_count = c["counters"]["-1/-1"].as_i64().unwrap_or(0);

    assert_eq!(
        plus_count, 1,
        "CR 704.5q: +1/+1 counter count should be 3 - 2 = 1"
    );
    assert_eq!(
        minus_count, 0,
        "CR 704.5q: -1/-1 counter count should be 2 - 2 = 0"
    );
}

#[test]
fn rules_automation_sba_token_cessation_cr704_5d() {
    let mut solo =
        Solo::start(vec![custom_deck(0, vec![]), custom_deck(1, vec![])], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[0]).unwrap();

    // Create a 1/1 Goblin token
    solo.act(Action::Token {
        name: "Goblin 1/1".into(),
        count: 1,
    })
    .unwrap();
    let snap = solo.view().unwrap().snapshot.unwrap();
    let token = array(&snap["battlefield"])
        .into_iter()
        .find(|c| c["token"].as_bool().unwrap_or(false))
        .unwrap();
    let token_id = id(&token["id"]);

    // Move token to Graveyard
    solo.act(Action::Move {
        cards: vec![token_id],
        to: To::Graveyard,
        shuffle: false,
    })
    .unwrap();

    // Trigger SBA check
    solo.act(Action::Correction).unwrap();

    // CR 704.5d: Token in non-battlefield zone ceases to exist!
    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let in_gy = array(&snap_after["public_zones"])
        .into_iter()
        .any(|c| id(&c["id"]) == token_id);
    let on_bf = array(&snap_after["battlefield"])
        .into_iter()
        .any(|c| id(&c["id"]) == token_id);

    assert!(
        !in_gy,
        "CR 704.5d: Token must cease to exist after leaving the battlefield"
    );
    assert!(!on_bf, "Token is not on battlefield");
}

#[test]
fn rules_automation_sba_legend_rule_cr704_5j() {
    let p0 = Id::new_v4();
    let card1_id = Id::new_v4();
    let card2_id = Id::new_v4();

    let duplicates = vec![
        (card1_id, "Thalia, Guardian of Thraben".to_string()),
        (card2_id, "Thalia, Guardian of Thraben".to_string()),
    ];
    let decision = crate::duels::rules::create_legend_rule_decision(
        p0,
        "Thalia, Guardian of Thraben",
        &duplicates,
    );

    assert_eq!(
        decision.kind,
        crate::duels::rules::DecisionKind::LegendRuleChoice
    );
    assert_eq!(
        decision.options.len(),
        2,
        "CR 704.5j: Decision presents each duplicate copy as a choice"
    );
}

#[test]
fn rules_automation_combat_first_strike_kills_blocker_before_regular_damage_cr702_4() {
    let setup0 = custom_deck(0, vec![("Attacker", "Creature", "{2}{W}")]);
    let setup1 = custom_deck(1, vec![("Blocker", "Creature", "{1}{G}")]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[0]).unwrap();

    let p0 = solo.seats[0];
    let p1 = solo.seats[1];
    solo.act(Action::AutoPass { enabled: false }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::AutoPass { enabled: false }).unwrap();
    solo.switch(p0).unwrap();

    let attacker_id = ensure_card_in_hand(&mut solo, "Attacker");
    solo.switch(p1).unwrap();
    let blocker_id = ensure_card_in_hand(&mut solo, "Blocker");

    solo.switch(p0).unwrap();
    advance_to_main(&mut solo);
    solo.switch(p0).unwrap();
    solo.act(Action::Place {
        cards: vec![attacker_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Grant attacker First Strike and sufficient power (e.g. 5 power vs 2 toughness blocker)
    solo.act(Action::Counter {
        cards: vec![attacker_id],
        name: "first_strike".into(),
        delta: 1,
    })
    .unwrap();
    solo.act(Action::Counter {
        cards: vec![attacker_id],
        name: "+1/+1".into(),
        delta: 3,
    })
    .unwrap(); // 2 base + 3 = 5/5 first strike

    solo.switch(p1).unwrap();
    solo.act(Action::Place {
        cards: vec![blocker_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap(); // 2/2 regular blocker

    // Advance to combat with p0 active
    for _ in 0..20 {
        let snap = solo.view().unwrap().snapshot.unwrap();
        if id(&snap["active"]) == p0 && snap["phase"] == "combat" {
            break;
        }
        let act = id(&snap["active"]);
        solo.switch(act).unwrap();
        let _ = solo.act(Action::Advance);
    }
    solo.switch(p0).unwrap();

    // Declare attack and block
    solo.act(Action::Attack {
        cards: vec![attacker_id],
        player: Some(p1),
    })
    .unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Block {
        cards: vec![blocker_id],
        attacker: Some(attacker_id),
    })
    .unwrap();

    // Advance combat damage to SecondMain
    solo.switch(p0).unwrap();
    solo.act(Action::Advance).unwrap();

    // CR 702.4: Attacker struck in First Strike step with 5 damage, killing the 2/2 blocker.
    // The blocker was destroyed before it could deal regular combat damage back to the attacker!
    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let bfield = array(&snap_after["battlefield"]);
    let att_card = bfield
        .into_iter()
        .find(|c| id(&c["id"]) == attacker_id)
        .unwrap();
    let att_damage = att_card["damage_marked"].as_i64().unwrap_or(0);

    assert_eq!(att_damage, 0, "CR 702.4: First strike creature kills blocker in first strike step; takes 0 damage in return");
}

#[test]
fn rules_automation_torbran_damage_modification_cr614_16_adds_two_damage() {
    let p0_deck = custom_deck(
        0,
        vec![
            (
                "Torbran, Thane of Red Fell",
                "Creature - Dwarf Noble",
                "{1}{R}{R}{R}",
            ),
            ("Lightning Bolt", "Instant", "{R}"),
        ],
    );
    let p1_deck = custom_deck(1, vec![]);

    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let torbran_id = ensure_card_in_hand(&mut solo, "Torbran, Thane of Red Fell");
    let bolt_id = ensure_card_in_hand(&mut solo, "Lightning Bolt");

    advance_to_main(&mut solo);
    setup_active_seat_with_lands(&mut solo, p0, 1);
    solo.act(Action::Place {
        cards: vec![torbran_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Cast Lightning Bolt targeting player 1 (starts at 40 life in commander)
    solo.act(Action::Cast {
        card: bolt_id,
        target: "Player 1".into(),
    })
    .unwrap();

    // Pass priority until resolution
    solo.switch(p0).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // Lightning Bolt base damage is 3. With Torbran, it is a red source dealing damage to an opponent:
    // CR 614.16: deals that much damage plus 2 instead (3 + 2 = 5 damage).
    // Player 1 life should be 40 - 5 = 35! (Not 40 - 6 = 34, confirming it adds 2, not doubles).
    let snap = solo.view().unwrap().snapshot.unwrap();
    let p1_life = array(&snap["players"])
        .into_iter()
        .find(|p| id(&p["id"]) == p1)
        .unwrap()["life"]
        .as_i64()
        .unwrap();

    assert_eq!(
        p1_life, 35,
        "CR 614.16: Torbran adds 2 damage to red sources (3 + 2 = 5; 40 - 5 = 35)"
    );
}

#[test]
fn rules_automation_concurrent_replacements_cr616_prevention_vs_torbran() {
    let p0_deck = custom_deck(
        0,
        vec![
            (
                "Torbran, Thane of Red Fell",
                "Creature - Dwarf Noble",
                "{1}{R}{R}{R}",
            ),
            ("Lightning Bolt", "Instant", "{R}"),
        ],
    );
    let p1_deck = custom_deck(1, vec![]);

    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let torbran_id = ensure_card_in_hand(&mut solo, "Torbran, Thane of Red Fell");
    let bolt_id = ensure_card_in_hand(&mut solo, "Lightning Bolt");

    advance_to_main(&mut solo);
    setup_active_seat_with_lands(&mut solo, p0, 1);
    solo.act(Action::Place {
        cards: vec![torbran_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Give player 1 a damage prevention shield (Prevent 3 damage)
    solo.switch(p1).unwrap();
    let game = solo.game_mut();
    game.replacement_effects
        .push(crate::duels::rules::ReplacementEffect {
            id: Id::new_v4(),
            source_id: None,
            controller: p1,
            kind: crate::duels::rules::ReplacementKind::PreventDamage {
                amount: 3,
                source_id: None,
                target_id: Some(p1),
            },
        });

    // P0 casts Lightning Bolt targeting P1
    solo.switch(p0).unwrap();
    solo.act(Action::Cast {
        card: bolt_id,
        target: "Player 1".into(),
    })
    .unwrap();

    solo.switch(p0).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // CR 616.1: Affected player (P1) applies prevention first:
    // 3 damage - 3 prevented = 0 damage.
    // Since damage is reduced to 0, Torbran's replacement does NOT apply (CR 614.16)!
    // P1 takes 0 damage and remains at 40 life!
    let snap = solo.view().unwrap().snapshot.unwrap();
    let p1_life = array(&snap["players"])
        .into_iter()
        .find(|p| id(&p["id"]) == p1)
        .unwrap()["life"]
        .as_i64()
        .unwrap();

    assert_eq!(
        p1_life, 40,
        "CR 616.1: Affected player applies prevention first, negating damage so Torbran does not add"
    );
}

#[test]
fn rules_automation_draw_triggers_teferis_tutelage_cr603() {
    let p0_deck = custom_deck(
        0,
        vec![
            ("Teferi's Tutelage", "Enchantment", "{2}{U}"),
            ("Divination", "Sorcery", "{2}{U}"),
        ],
    );
    let p1_deck = custom_deck(1, vec![]);

    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let tutelage_id = ensure_card_in_hand(&mut solo, "Teferi's Tutelage");
    let divination_id = ensure_card_in_hand(&mut solo, "Divination");

    advance_to_main(&mut solo);
    setup_active_seat_with_lands(&mut solo, p0, 3);
    solo.act(Action::Place {
        cards: vec![tutelage_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Cast Divination (draws 2 cards)
    solo.act(Action::Cast {
        card: divination_id,
        target: String::new(),
    })
    .unwrap();

    // Resolve Divination
    solo.switch(p0).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // Drawing 2 cards triggered Teferi's Tutelage 2 times!
    let snap = solo.view().unwrap().snapshot.unwrap();
    let stack_len = array(&snap["stack"]).len();
    assert_eq!(
        stack_len, 2,
        "CR 603: Teferi's Tutelage triggers twice for 2 cards drawn"
    );

    // Resolve the two Tutelage triggers
    for _ in 0..2 {
        solo.switch(p0).unwrap();
        solo.act(Action::Pass).unwrap();
        solo.switch(p1).unwrap();
        solo.act(Action::Pass).unwrap();
        solo.switch(p0).unwrap();
        solo.act(Action::Resolve {
            to: To::Graveyard,
            countered: false,
        })
        .unwrap();
    }

    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let p1_grave_count = array(&snap_after["public_zones"])
        .into_iter()
        .filter(|c| id(&c["owner"]) == p1 && c["zone"] == "graveyard")
        .count();

    assert_eq!(
        p1_grave_count, 4,
        "CR 603: 2 Tutelage triggers mill 2 cards each = 4 cards in graveyard"
    );
}

#[test]
fn rules_automation_nested_cascading_triggers_dragon_fodder_soul_warden_cr603_2() {
    let p0_deck = custom_deck(
        0,
        vec![
            ("Soul Warden", "Creature", "{W}"),
            ("Dragon Fodder", "Sorcery", "{1}{R}"),
        ],
    );
    let p1_deck = custom_deck(1, vec![]);

    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let warden_id = ensure_card_in_hand(&mut solo, "Soul Warden");
    let fodder_id = ensure_card_in_hand(&mut solo, "Dragon Fodder");

    advance_to_main(&mut solo);
    setup_active_seat_with_lands(&mut solo, p0, 2);
    solo.act(Action::Place {
        cards: vec![warden_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Cast Dragon Fodder (creates two 1/1 tokens)
    solo.act(Action::Cast {
        card: fodder_id,
        target: String::new(),
    })
    .unwrap();

    // Resolve Dragon Fodder
    solo.switch(p0).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // Token creation triggered Soul Warden twice during spell resolution (CR 603.2)!
    let snap = solo.view().unwrap().snapshot.unwrap();
    let stack_len = array(&snap["stack"]).len();
    assert_eq!(
        stack_len, 2,
        "CR 603.2: 2 Soul Warden triggers queued from token creations during resolution"
    );

    // Resolve both triggers
    for _ in 0..2 {
        solo.switch(p0).unwrap();
        solo.act(Action::Pass).unwrap();
        solo.switch(p1).unwrap();
        solo.act(Action::Pass).unwrap();
        solo.switch(p0).unwrap();
        solo.act(Action::Resolve {
            to: To::Graveyard,
            countered: false,
        })
        .unwrap();
    }

    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let p0_life = array(&snap_after["players"])
        .into_iter()
        .find(|p| id(&p["id"]) == p0)
        .unwrap()["life"]
        .as_i64()
        .unwrap();

    // Started at 40 life, gained 2 life from 2 tokens = 42 life!
    assert_eq!(
        p0_life, 42,
        "CR 603.2: Soul Warden gained 2 life from 2 goblin tokens created"
    );
}

#[test]
fn rules_automation_delayed_triggers_at_end_step_cr603_7() {
    let p0_deck = custom_deck(0, vec![]);
    let p1_deck = custom_deck(1, vec![]);

    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    advance_to_main(&mut solo);

    // Schedule a delayed trigger for the end step (e.g. gain 5 life at end of turn)
    let game = solo.game_mut();
    game.delayed_triggers
        .push(crate::duels::rules::DelayedTrigger::new(
            Id::new_v4(),
            "Delayed Boon".into(),
            p0,
            "end",
            "Guadagni 5 punti vita alla fine del turno.".into(),
            vec![crate::duels::rules::Effect::GainLife { amount: 5 }],
        ));

    // Advance through SecondMain to End phase
    for _ in 0..10 {
        let snap = solo.view().unwrap().snapshot.unwrap();
        if snap["phase"] == "end" {
            break;
        }
        let act = id(&snap["active"]);
        solo.switch(act).unwrap();
        let _ = solo.act(Action::Advance);
    }

    // Delayed trigger fired and is now on the stack!
    let snap = solo.view().unwrap().snapshot.unwrap();
    let stack_len = array(&snap["stack"]).len();
    assert_eq!(
        stack_len, 1,
        "CR 603.7: Delayed trigger placed on the stack at the beginning of the end step"
    );

    // Active player and opponent pass priority to resolve the delayed trigger
    let active_player = id(&snap["active"]);
    let other_player = if active_player == p0 { p1 } else { p0 };

    solo.switch(active_player).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(other_player).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(active_player).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let p0_life = array(&snap_after["players"])
        .into_iter()
        .find(|p| id(&p["id"]) == p0)
        .unwrap()["life"]
        .as_i64()
        .unwrap();

    assert_eq!(
        p0_life, 45,
        "CR 603.7: Delayed trigger resolved, player gained 5 life (40 + 5 = 45)"
    );
}

#[test]
fn rules_automation_player_elimination_cr800_4_four_players() {
    let p0_deck = custom_deck(0, vec![("Permanent P0", "Enchantment", "{1}{W}")]);
    let p1_deck = custom_deck(1, vec![("Permanent P1", "Creature", "{1}{G}")]);
    let p2_deck = custom_deck(2, vec![]);
    let p3_deck = custom_deck(3, vec![]);

    let mut solo = Solo::start(vec![p0_deck, p1_deck, p2_deck, p3_deck], vec![]).unwrap();
    let seats = solo.seats().to_vec();
    for seat in &seats {
        solo.switch(*seat).unwrap();
        solo.act(Action::Keep { bottom: vec![] }).unwrap();
    }
    let _p0 = seats[0];
    let p1 = seats[1];

    solo.switch(p1).unwrap();
    let p1_perm = ensure_card_in_hand(&mut solo, "Permanent P1");
    advance_to_main(&mut solo);
    solo.switch(p1).unwrap();
    solo.act(Action::Place {
        cards: vec![p1_perm],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Verify P1 permanent is on the battlefield
    let snap = solo.view().unwrap().snapshot.unwrap();
    let bfield = array(&snap["battlefield"]);
    assert!(bfield.iter().any(|c| id(&c["id"]) == p1_perm));

    // Reduce P1's life to 0
    let game = solo.game_mut();
    let p1_seat = game.seat(p1).unwrap();
    game.players[p1_seat].public.life = 0;
    let sba_triggered = game.check_state_based_actions();
    assert!(
        sba_triggered,
        "CR 704.5a: State-based actions trigger when player reaches 0 life"
    );

    // CR 800.4a: Player 1 is eliminated, all cards owned by Player 1 leave the game!
    assert!(
        !game.cards.contains_key(&p1_perm),
        "CR 800.4a: Eliminated player's permanents leave the game"
    );
    assert!(
        game.players[p1_seat].public.conceded,
        "CR 800.4: Player 1 is marked as conceded/eliminated"
    );
    assert_eq!(game.living(), 3, "CR 800.4: 3 players remain in the game");
}

#[test]
fn rules_p0_illegal_attack_with_land_rejected_and_state_unchanged() {
    let p0_deck = custom_deck(0, vec![("Forest", "Basic Land — Forest", "")]);
    let p1_deck = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let forest_id = ensure_card_in_hand(&mut solo, "Forest");
    advance_until_seat_active_main(&mut solo, p0);
    solo.act(Action::Place {
        cards: vec![forest_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Advance to Combat phase
    solo.act(Action::Advance).unwrap();
    let snap_combat = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap_combat["phase"], "combat");

    // Attempt illegal attack with non-creature land
    let attack_res = solo.act(Action::Attack {
        cards: vec![forest_id],
        player: Some(p1),
    });

    assert!(
        attack_res.is_err(),
        "CR 508.1a: Attack declaration with non-creature land must be rejected"
    );
    let err_msg = attack_res.unwrap_err();
    assert!(
        err_msg.contains("non è una creatura e non può attaccare"),
        "Error message must specify non-creature restriction (CR 508.1a): {err_msg}"
    );

    // State must remain strictly unchanged!
    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let forest_after = array(&snap_after["battlefield"])
        .iter()
        .find(|c| id(&c["id"]) == forest_id)
        .unwrap();
    assert_eq!(
        forest_after["attacking"],
        Value::Null,
        "Rejected attacker must NOT be marked attacking"
    );
    assert_eq!(
        forest_after["tapped"].as_bool().unwrap(),
        false,
        "Rejected attacker must NOT be tapped"
    );
}

#[test]
fn rules_p0_illegal_attack_with_tapped_creature_rejected_and_state_unchanged() {
    let p0_deck = custom_deck(0, vec![("Grizzly Bears", "Creature — Bear", "{1}{G}")]);
    let p1_deck = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let bear_id = ensure_card_in_hand(&mut solo, "Grizzly Bears");
    advance_until_seat_active_main(&mut solo, p0);
    solo.act(Action::Place {
        cards: vec![bear_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Tap the creature manually before combat
    solo.act(Action::Tap {
        cards: vec![bear_id],
        value: true,
    })
    .unwrap();

    // Advance to Combat phase
    solo.act(Action::Advance).unwrap();
    let snap_combat = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap_combat["phase"], "combat");

    // Attempt illegal attack with tapped creature
    let attack_res = solo.act(Action::Attack {
        cards: vec![bear_id],
        player: Some(p1),
    });

    assert!(
        attack_res.is_err(),
        "CR 508.1a: Attack declaration with tapped creature must be rejected"
    );
    let err_msg = attack_res.unwrap_err();
    assert!(
        err_msg.contains("è già TAPpata e non può attaccare"),
        "Error message must specify tapped restriction: {err_msg}"
    );

    // State must remain strictly unchanged!
    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let bear_after = array(&snap_after["battlefield"])
        .iter()
        .find(|c| id(&c["id"]) == bear_id)
        .unwrap();
    assert_eq!(
        bear_after["attacking"],
        Value::Null,
        "Rejected attacker must NOT be marked attacking"
    );
}

#[test]
fn rules_p0_legal_attack_with_animated_land_accepted() {
    let p0_deck = custom_deck(0, vec![("Mishra's Factory", "Land", "")]);
    let p1_deck = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let land_id = ensure_card_in_hand(&mut solo, "Mishra's Factory");
    advance_until_seat_active_main(&mut solo, p0);
    solo.act(Action::Place {
        cards: vec![land_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Animate the land via Layer 4 continuous effect (Land becomes a Creature)
    let game = solo.game_mut();
    game.continuous_effects
        .push(crate::duels::rules::ContinuousEffect {
            id: Id::new_v4(),
            source_id: Some(land_id),
            controller: p0,
            layer: crate::duels::rules::Layer::Layer4Type,
            duration: crate::duels::rules::EffectDuration::UntilEndOfTurn,
            timestamp: 1,
            modifier: crate::duels::rules::ContinuousModifier::ChangeType {
                kinds: vec![crate::duels::rules::CardKind::Creature],
                filter: crate::duels::rules::TargetFilter::SingleCard(land_id),
            },
        });
    // Layer 7c: set 2/2 base P/T
    game.continuous_effects
        .push(crate::duels::rules::ContinuousEffect {
            id: Id::new_v4(),
            source_id: Some(land_id),
            controller: p0,
            layer: crate::duels::rules::Layer::Layer7cModifyPT,
            duration: crate::duels::rules::EffectDuration::UntilEndOfTurn,
            timestamp: 2,
            modifier: crate::duels::rules::ContinuousModifier::ModifyPowerToughness {
                power: 2,
                toughness: 2,
                filter: crate::duels::rules::TargetFilter::SingleCard(land_id),
            },
        });

    // Advance to Combat phase
    solo.act(Action::Advance).unwrap();
    let snap_combat = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap_combat["phase"], "combat");

    // Legal attack with animated land creature must be accepted!
    let attack_res = solo.act(Action::Attack {
        cards: vec![land_id],
        player: Some(p1),
    });
    assert!(
        attack_res.is_ok(),
        "Animated land creature can legally attack"
    );

    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let land_after = array(&snap_after["battlefield"])
        .iter()
        .find(|c| id(&c["id"]) == land_id)
        .unwrap();
    assert_eq!(
        id(&land_after["attacking"]),
        p1,
        "Animated land is marked attacking P1"
    );
    assert_eq!(
        land_after["tapped"].as_bool().unwrap(),
        true,
        "Animated land tapped upon attacking"
    );
}

#[test]
fn rules_p0_illegal_block_with_land_rejected_and_state_unchanged() {
    let p0_deck = custom_deck(0, vec![("Attacker", "Creature — Wolf", "{1}{G}")]);
    let p1_deck = custom_deck(1, vec![("Island", "Basic Land — Island", "")]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let att_id = ensure_card_in_hand(&mut solo, "Attacker");
    solo.switch(p1).unwrap();
    let land_id = ensure_card_in_hand(&mut solo, "Island");

    solo.switch(p0).unwrap();
    advance_until_seat_active_main(&mut solo, p0);
    solo.act(Action::Place {
        cards: vec![att_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    solo.switch(p1).unwrap();
    solo.act(Action::Place {
        cards: vec![land_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // P0 advances to Combat and attacks P1
    solo.switch(p0).unwrap();
    solo.act(Action::Advance).unwrap();
    solo.act(Action::Attack {
        cards: vec![att_id],
        player: Some(p1),
    })
    .unwrap();

    // Pass to P1 declare blockers step
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();

    // P1 tries to block with Island (non-creature land)
    let block_res = solo.act(Action::Block {
        cards: vec![land_id],
        attacker: Some(att_id),
    });

    assert!(
        block_res.is_err(),
        "CR 509.1a: Non-creature land cannot be declared as a blocker"
    );
    let err_msg = block_res.unwrap_err();
    assert!(
        err_msg.contains("non è una creatura e non può bloccare"),
        "Error message must specify non-creature blocker restriction: {err_msg}"
    );

    // State must remain strictly unchanged!
    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let land_after = array(&snap_after["battlefield"])
        .iter()
        .find(|c| id(&c["id"]) == land_id)
        .unwrap();
    assert_eq!(
        land_after["blocking"],
        Value::Null,
        "Rejected blocker must NOT be marked blocking"
    );
}

// =========================================================================
// LEVEL A: BUG REPRODUCTION TESTS (DUELLI 6.3 - GLM AUDIT VERIFICATION)
// These tests verify that the 3 critical bug scenarios fail before our fixes.
// =========================================================================

#[test]
fn test_level_a_reproduce_whenever_creature_dies_untriggered() {
    let p0_deck = custom_deck(
        0,
        vec![("Doomed Traveler", "Creature — Human Soldier", "{W}")],
    );
    let p1_deck = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let traveler_id = ensure_card_in_hand(&mut solo, "Doomed Traveler");
    advance_until_seat_active_main(&mut solo, p0);

    // Place Doomed Traveler onto battlefield
    solo.act(Action::Place {
        cards: vec![traveler_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Now move/destroy Doomed Traveler to Graveyard
    solo.act(Action::Move {
        cards: vec![traveler_id],
        to: To::Graveyard,
        shuffle: false,
    })
    .unwrap();

    // Per CR 603.2, its death trigger must be placed on the stack!
    let snap = solo.view().unwrap().snapshot.unwrap();
    let stack = array(&snap["stack"]);
    assert!(
        !stack.is_empty(),
        "CR 603.2 BUG CONFIRMED: Doomed Traveler died but no death trigger was placed on the stack!"
    );
}

#[test]
fn test_level_a_reproduce_whenever_attacks_untriggered() {
    let p0_deck = custom_deck(
        0,
        vec![("Hero of Bladehold", "Creature — Human Knight", "{2}{W}{W}")],
    );
    let p1_deck = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let hero_id = ensure_card_in_hand(&mut solo, "Hero of Bladehold");
    advance_until_seat_active_main(&mut solo, p0);

    solo.act(Action::Place {
        cards: vec![hero_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Advance to Combat
    solo.act(Action::Advance).unwrap();

    // Declare attack
    solo.act(Action::Attack {
        cards: vec![hero_id],
        player: Some(p1),
    })
    .unwrap();

    // Per CR 508.1m / CR 603.2, attack triggers must be on the stack!
    let snap = solo.view().unwrap().snapshot.unwrap();
    let stack = array(&snap["stack"]);
    assert!(
        !stack.is_empty(),
        "CR 508.1m BUG CONFIRMED: Hero of Bladehold attacked but attack trigger was not placed on stack!"
    );
}

#[test]
fn test_level_a_reproduce_non_active_player_upkeep_trigger_ignored() {
    let p0_deck = custom_deck(0, vec![]);
    let p1_deck = custom_deck(1, vec![("Phyrexian Arena", "Enchantment", "{1}{B}{B}")]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    // P1 places Phyrexian Arena on battlefield
    let arena_id = ensure_card_in_hand(&mut solo, "Phyrexian Arena");
    advance_until_seat_active_main(&mut solo, p1);
    solo.act(Action::Place {
        cards: vec![arena_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Pass turns until P0 is the active player at Upkeep:
    for _ in 0..40 {
        let snap = solo.view().unwrap().snapshot.unwrap();
        let active = id(&snap["active"]);
        let phase = snap["phase"].as_str().unwrap_or("");
        if active == p0 && phase == "upkeep" {
            solo.switch(p0).unwrap();
            break;
        }
        solo.switch(active).unwrap();
        let _ = solo.act(Action::Advance);
    }

    let snap = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap["phase"], "upkeep", "Game must be in Upkeep phase");
    assert_eq!(
        id(&snap["active"]),
        p0,
        "P0 must be active player during this upkeep"
    );

    // Under CR 503.1 / CR 603.3b, non-active player P1's upkeep trigger MUST fire and be on the stack!
    let snap = solo.view().unwrap().snapshot.unwrap();
    let stack = array(&snap["stack"]);
    assert!(
        !stack.is_empty(),
        "CR 503.1 / CR 603.3b BUG CONFIRMED: Non-active player's upkeep trigger was ignored during P0's upkeep!"
    );
}

// =========================================================================
// DUELLI 6.3 MANDATORY INTEGRATION SCENARIOS (SECTION 6)
// =========================================================================

// Scenario 1: Upkeep trigger for active and non-active player
#[test]
fn test_duels_63_scenario_1_phase_triggers_active_and_non_active() {
    let p0_deck = custom_deck(0, vec![("Phyrexian Arena", "Enchantment", "{1}{B}{B}")]);
    let p1_deck = custom_deck(1, vec![("Phyrexian Arena", "Enchantment", "{1}{B}{B}")]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let arena_p1 = ensure_card_in_hand(&mut solo, "Phyrexian Arena");
    advance_until_seat_active_main(&mut solo, p1);
    solo.act(Action::Place {
        cards: vec![arena_p1],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    solo.switch(p0).unwrap();
    let arena_p0 = ensure_card_in_hand(&mut solo, "Phyrexian Arena");
    advance_until_seat_active_main(&mut solo, p0);
    solo.act(Action::Place {
        cards: vec![arena_p0],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Advance turns until P0's upkeep:
    for _ in 0..40 {
        let snap = solo.view().unwrap().snapshot.unwrap();
        let active = id(&snap["active"]);
        let phase = snap["phase"].as_str().unwrap_or("");
        if active == p0 && phase == "upkeep" {
            solo.switch(p0).unwrap();
            break;
        }
        if !array(&snap["stack"]).is_empty() {
            let seats = solo.seats().to_vec();
            for s in seats {
                solo.switch(s).unwrap();
                let _ = solo.act(Action::Pass);
            }
            solo.switch(active).unwrap();
            let _ = solo.act(Action::Resolve {
                to: To::Graveyard,
                countered: false,
            });
            continue;
        }
        solo.switch(active).unwrap();
        let _ = solo.act(Action::Advance);
    }

    let snap = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap["phase"], "upkeep");
    assert_eq!(id(&snap["active"]), p0);

    // Both players' triggers should be on the stack in APNAP order
    let stack = array(&snap["stack"]);
    assert_eq!(
        stack.len(),
        2,
        "Both active (P0) and non-active (P1) upkeep triggers must be on stack"
    );
    // P0's trigger was queued first (bottom: stack[0]), P1's trigger was queued second (top: stack[1])
    assert_eq!(
        id(&stack[0]["actor"]),
        p0,
        "APNAP CR 101.4: Active player P0's trigger is on bottom"
    );
    assert_eq!(
        id(&stack[1]["actor"]),
        p1,
        "APNAP CR 101.4: Non-active player P1's trigger is on top and resolves first"
    );

    // Pass priority from both players to resolve P1's trigger
    let p1_life_before = solo.view().unwrap().snapshot.unwrap()["players"][1]["life"]
        .as_i64()
        .unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    let snap_after_p1 = solo.view().unwrap().snapshot.unwrap();
    let p1_life_after = snap_after_p1["players"][1]["life"].as_i64().unwrap();
    assert_eq!(
        p1_life_after,
        p1_life_before - 1,
        "P1 lost 1 life from Phyrexian Arena resolution"
    );
    assert_eq!(
        array(&snap_after_p1["stack"]).len(),
        1,
        "One trigger remaining on stack (P0's)"
    );

    // Pass priority to resolve P0's trigger
    let p0_life_before = solo.view().unwrap().snapshot.unwrap()["players"][0]["life"]
        .as_i64()
        .unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    let snap_after_all = solo.view().unwrap().snapshot.unwrap();
    let p0_life_after = snap_after_all["players"][0]["life"].as_i64().unwrap();
    assert_eq!(
        p0_life_after,
        p0_life_before - 1,
        "P0 lost 1 life from Phyrexian Arena resolution"
    );
    assert!(
        array(&snap_after_all["stack"]).is_empty(),
        "Stack is now clean"
    );
}

// Scenario 2: Draw trigger from spell vs turn draw
#[test]
fn test_duels_63_scenario_2_draw_triggers_spell_vs_turn_draw() {
    let p0_deck = custom_deck(
        0,
        vec![
            ("Teferi's Tutelage", "Enchantment", "{2}{U}"),
            ("Divination", "Sorcery", "{2}{U}"),
        ],
    );
    let p1_deck = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let tutelage_id = ensure_card_in_hand(&mut solo, "Teferi's Tutelage");
    let div_id = ensure_card_in_hand(&mut solo, "Divination");
    advance_until_seat_active_main(&mut solo, p0);
    setup_active_seat_with_lands(&mut solo, p0, 3);

    // Place Teferi's Tutelage onto battlefield
    solo.act(Action::Place {
        cards: vec![tutelage_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Case A: Draw from spell (Divination: draw 2 cards)
    solo.act(Action::Cast {
        card: div_id,
        target: String::new(),
    })
    .unwrap();

    // Pass priority and resolve Divination
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // Divination drew 2 cards -> Teferi's Tutelage triggered twice!
    let snap = solo.view().unwrap().snapshot.unwrap();
    let stack = array(&snap["stack"]);
    assert_eq!(
        stack.len(),
        2,
        "Drawing 2 cards from Divination triggers Teferi's Tutelage twice"
    );

    // Resolve both mill triggers
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    let snap_after_spell = solo.view().unwrap().snapshot.unwrap();
    let p1_gy = array(&snap_after_spell["public_zones"])
        .iter()
        .filter(|c| c["zone"] == "graveyard" && id(&c["owner"]) == p1)
        .count();
    assert_eq!(p1_gy, 4, "Opponent milled 4 cards (2 per drawn card)");
}

// Scenario 3: Death trigger vs exile vs sacrifice
#[test]
fn test_duels_63_scenario_3_creature_death_vs_exile_vs_sacrifice() {
    let p0_deck = custom_deck(
        0,
        vec![
            ("Doomed Traveler", "Creature — Human Soldier", "{W}"),
            ("Doomed Traveler", "Creature — Human Soldier", "{W}"),
        ],
    );
    let p1_deck = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let t1 = ensure_card_in_hand(&mut solo, "Doomed Traveler");
    advance_until_seat_active_main(&mut solo, p0);

    // Place Traveler 1 onto battlefield
    solo.act(Action::Place {
        cards: vec![t1],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Case A: Sacrificed / moved to Graveyard -> triggers death trigger!
    solo.act(Action::Move {
        cards: vec![t1],
        to: To::Graveyard,
        shuffle: false,
    })
    .unwrap();

    let snap = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        array(&snap["stack"]).len(),
        1,
        "Moving creature from battlefield to graveyard triggers death ability"
    );

    // Resolve death trigger -> creates 1/1 Spirit token
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    let snap_token = solo.view().unwrap().snapshot.unwrap();
    let bf = array(&snap_token["battlefield"]);
    let token = bf
        .iter()
        .find(|c| c["info"]["name"].as_str().unwrap().contains("Spirito"));
    assert!(
        token.is_some(),
        "Token creature created on death trigger resolution"
    );

    // Case B: Moving creature to Exile does NOT trigger death ability (CR 700.4)!
    let t2 = ensure_card_in_hand(&mut solo, "Doomed Traveler");
    solo.act(Action::Place {
        cards: vec![t2],
        position: Position { x: 70, y: 70 },
        pile: false,
    })
    .unwrap();

    solo.act(Action::Move {
        cards: vec![t2],
        to: To::Exile,
        shuffle: false,
    })
    .unwrap();

    let snap_exile = solo.view().unwrap().snapshot.unwrap();
    assert!(
        array(&snap_exile["stack"]).is_empty(),
        "CR 700.4: Exiling a creature does NOT trigger death abilities"
    );
}

// Scenario 4: Attack triggers declared and resolved
#[test]
fn test_duels_63_scenario_4_combat_attack_triggers() {
    let p0_deck = custom_deck(
        0,
        vec![("Hero of Bladehold", "Creature — Human Knight", "{2}{W}{W}")],
    );
    let p1_deck = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let hero_id = ensure_card_in_hand(&mut solo, "Hero of Bladehold");
    advance_until_seat_active_main(&mut solo, p0);

    solo.act(Action::Place {
        cards: vec![hero_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Advance to Combat
    solo.act(Action::Advance).unwrap();

    // Declare attack
    solo.act(Action::Attack {
        cards: vec![hero_id],
        player: Some(p1),
    })
    .unwrap();

    let snap = solo.view().unwrap().snapshot.unwrap();
    let stack = array(&snap["stack"]);
    assert_eq!(
        stack.len(),
        1,
        "CR 508.1m: Attack trigger enqueued on attack declaration"
    );

    // Pass and resolve attack trigger
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // Two 1/1 Soldier tokens entered battlefield
    let snap_after = solo.view().unwrap().snapshot.unwrap();
    let soldiers = array(&snap_after["battlefield"])
        .iter()
        .filter(|c| c["info"]["name"].as_str().unwrap().contains("Soldato"))
        .count();
    assert_eq!(
        soldiers, 2,
        "Hero of Bladehold attack trigger created two 1/1 Soldier tokens"
    );
}

// Scenario 5: Multiple simultaneous triggers in APNAP order
#[test]
fn test_duels_63_scenario_5_simultaneous_triggers_apnap_order() {
    let p0_deck = custom_deck(0, vec![("Phyrexian Arena", "Enchantment", "{1}{B}{B}")]);
    let p1_deck = custom_deck(1, vec![("Phyrexian Arena", "Enchantment", "{1}{B}{B}")]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let a1 = ensure_card_in_hand(&mut solo, "Phyrexian Arena");
    advance_until_seat_active_main(&mut solo, p1);
    solo.act(Action::Place {
        cards: vec![a1],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    solo.switch(p0).unwrap();
    let a0 = ensure_card_in_hand(&mut solo, "Phyrexian Arena");
    advance_until_seat_active_main(&mut solo, p0);
    solo.act(Action::Place {
        cards: vec![a0],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Advance to P0's Upkeep
    for _ in 0..40 {
        let snap = solo.view().unwrap().snapshot.unwrap();
        let active = id(&snap["active"]);
        let phase = snap["phase"].as_str().unwrap_or("");
        if active == p0 && phase == "upkeep" {
            solo.switch(p0).unwrap();
            break;
        }
        if !array(&snap["stack"]).is_empty() {
            let seats = solo.seats().to_vec();
            for s in seats {
                solo.switch(s).unwrap();
                let _ = solo.act(Action::Pass);
            }
            solo.switch(active).unwrap();
            let _ = solo.act(Action::Resolve {
                to: To::Graveyard,
                countered: false,
            });
            continue;
        }
        solo.switch(active).unwrap();
        let _ = solo.act(Action::Advance);
    }

    let snap = solo.view().unwrap().snapshot.unwrap();
    let stack = array(&snap["stack"]);
    assert_eq!(stack.len(), 2);
    // Stack is LIFO: stack[0] was put first (Active Player P0), stack[1] was put second (Non-Active Player P1)
    assert_eq!(
        id(&stack[0]["actor"]),
        p0,
        "APNAP rule CR 101.4: Active player's trigger goes on stack first"
    );
    assert_eq!(
        id(&stack[1]["actor"]),
        p1,
        "APNAP rule CR 101.4: Non-active player's trigger goes on stack second and resolves first"
    );
}

// Scenario 6: Chained events (Death -> Token ETB -> Life Gain -> Counter addition)
#[test]
fn test_duels_63_scenario_6_chained_events() {
    let p0_deck = custom_deck(
        0,
        vec![
            ("Doomed Traveler", "Creature — Human Soldier", "{W}"),
            ("Soul Warden", "Creature — Human Cleric", "{W}"),
            ("Ajani's Pridemate", "Creature — Cat Soldier", "{1}{W}"),
        ],
    );
    let p1_deck = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let traveler = ensure_card_in_hand(&mut solo, "Doomed Traveler");
    let warden = ensure_card_in_hand(&mut solo, "Soul Warden");
    let pridemate = ensure_card_in_hand(&mut solo, "Ajani's Pridemate");
    advance_until_seat_active_main(&mut solo, p0);

    // Place all three on battlefield
    solo.act(Action::Place {
        cards: vec![warden],
        position: Position { x: 30, y: 30 },
        pile: false,
    })
    .unwrap();
    solo.act(Action::Place {
        cards: vec![pridemate],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();
    solo.act(Action::Place {
        cards: vec![traveler],
        position: Position { x: 70, y: 70 },
        pile: false,
    })
    .unwrap();

    // Clear any ETB triggers from setting up
    while !array(&solo.view().unwrap().snapshot.unwrap()["stack"]).is_empty() {
        solo.switch(p0).unwrap();
        let _ = solo.act(Action::Pass);
        solo.switch(p1).unwrap();
        let _ = solo.act(Action::Pass);
        solo.switch(p0).unwrap();
        let _ = solo.act(Action::Resolve {
            to: To::Graveyard,
            countered: false,
        });
    }

    // Record initial life and initial counters
    let initial_life = solo.view().unwrap().snapshot.unwrap()["players"][0]["life"]
        .as_i64()
        .unwrap();
    let initial_counters = {
        let snap_init = solo.view().unwrap().snapshot.unwrap();
        let pm_init = array(&snap_init["battlefield"])
            .iter()
            .find(|c| id(&c["id"]) == pridemate)
            .unwrap();
        pm_init["counters"]["+1/+1"].as_i64().unwrap_or(0)
    };

    // STEP 1: Sacrifice Doomed Traveler -> CreatureDied event!
    solo.act(Action::Move {
        cards: vec![traveler],
        to: To::Graveyard,
        shuffle: false,
    })
    .unwrap();

    // Death trigger on stack
    let snap_s1 = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        array(&snap_s1["stack"]).len(),
        1,
        "Step 1: Death trigger on stack"
    );

    // Resolve death trigger -> creates 1/1 Spirit token -> PermanentEntered event!
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // STEP 2: Token entering triggered Soul Warden (WheneverAnotherCreatureEnters)!
    let snap_s2 = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        array(&snap_s2["stack"]).len(),
        1,
        "Step 2: Token ETB automatically triggered Soul Warden!"
    );

    // Resolve Soul Warden trigger -> gains 1 life -> LifeGained event!
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // STEP 3: Life gained automatically triggered Ajani's Pridemate (WheneverLifeGained)!
    let snap_s3 = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        array(&snap_s3["stack"]).len(),
        1,
        "Step 3: Life gain automatically triggered Ajani's Pridemate!"
    );

    // Resolve Ajani's Pridemate trigger -> adds +1/+1 counter!
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // FINAL STATE CHECK:
    let snap_final = solo.view().unwrap().snapshot.unwrap();
    assert!(
        array(&snap_final["stack"]).is_empty(),
        "All chained triggers successfully resolved"
    );
    let life_final = snap_final["players"][0]["life"].as_i64().unwrap();
    assert_eq!(life_final, initial_life + 1, "Life gained = +1");

    let pm_card = array(&snap_final["battlefield"])
        .iter()
        .find(|c| id(&c["id"]) == pridemate)
        .unwrap();
    let counters = &pm_card["counters"];
    assert_eq!(
        counters["+1/+1"].as_i64().unwrap(),
        initial_counters + 1,
        "Ajani's Pridemate received a +1/+1 counter from chained trigger execution"
    );
}

// Scenario 7: Private choice (decision modal directed to correct player)
#[test]
fn test_duels_63_scenario_7_private_choice_decision() {
    let p0_deck = custom_deck(0, vec![("Divination", "Sorcery", "{2}{U}")]);
    let p1_deck = custom_deck(1, vec![("Rhystic Study", "Enchantment", "{2}{U}")]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let study = ensure_card_in_hand(&mut solo, "Rhystic Study");
    advance_until_seat_active_main(&mut solo, p1);
    solo.act(Action::Place {
        cards: vec![study],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // P0 turn
    solo.switch(p0).unwrap();
    let div = ensure_card_in_hand(&mut solo, "Divination");
    advance_until_seat_active_main(&mut solo, p0);
    setup_active_seat_with_lands(&mut solo, p0, 3);

    // P0 casts Divination while P1 controls Rhystic Study
    solo.act(Action::Cast {
        card: div,
        target: String::new(),
    })
    .unwrap();

    // Rhystic Study triggers for P1: puts trigger on stack
    let snap = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        array(&snap["stack"]).len(),
        2,
        "Divination on stack, Rhystic Study trigger on top"
    );

    // Pass priority and resolve Rhystic Study trigger
    solo.act(Action::Pass).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    // Now a pending decision must exist for P0 (the caster) to choose whether to pay {1}!
    let snap_dec = solo.view().unwrap().snapshot.unwrap();
    let dec = snap_dec["pending_decision"]
        .as_object()
        .expect("Pending decision must exist");
    assert_eq!(
        id(&dec["player"]),
        p0,
        "Private choice must be directed to P0 (the spellcaster)"
    );

    // P1 attempting to make P0's decision MUST be rejected!
    solo.switch(p1).unwrap();
    let dec_id = id(&dec["id"]);
    let illegal_res = solo.act(Action::DecisionChoice {
        decision_id: dec_id,
        choice: "pay_1".into(),
    });
    assert!(
        illegal_res.is_err(),
        "Opponent cannot make the private decision"
    );

    // P0 makes the decision
    solo.switch(p0).unwrap();
    let legal_res = solo.act(Action::DecisionChoice {
        decision_id: dec_id,
        choice: "decline".into(),
    });
    assert!(legal_res.is_ok(), "P0 can make the decision");
}

// Scenario 8: Generalization (two different cards using the same event pipeline)
#[test]
fn test_duels_63_scenario_8_generalization_two_different_cards_same_event() {
    let p0_deck = custom_deck(
        0,
        vec![
            ("Soul Warden", "Creature — Human Cleric", "{W}"),
            ("Essence Warden", "Creature — Elf Shaman", "{G}"),
            ("Grizzly Bears", "Creature — Bear", "{1}{G}"),
        ],
    );
    let p1_deck = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let soul_warden = ensure_card_in_hand(&mut solo, "Soul Warden");
    let essence_warden = ensure_card_in_hand(&mut solo, "Essence Warden");
    let bears = ensure_card_in_hand(&mut solo, "Grizzly Bears");
    advance_until_seat_active_main(&mut solo, p0);

    // Place both wardens onto battlefield
    solo.act(Action::Place {
        cards: vec![soul_warden],
        position: Position { x: 30, y: 30 },
        pile: false,
    })
    .unwrap();
    solo.act(Action::Place {
        cards: vec![essence_warden],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Clear any setup triggers
    while !array(&solo.view().unwrap().snapshot.unwrap()["stack"]).is_empty() {
        solo.switch(p0).unwrap();
        let _ = solo.act(Action::Pass);
        solo.switch(p1).unwrap();
        let _ = solo.act(Action::Pass);
        solo.switch(p0).unwrap();
        let _ = solo.act(Action::Resolve {
            to: To::Graveyard,
            countered: false,
        });
    }

    // Now another creature enters: Grizzly Bears!
    solo.act(Action::Place {
        cards: vec![bears],
        position: Position { x: 70, y: 70 },
        pile: false,
    })
    .unwrap();

    // BOTH cards (Soul Warden and Essence Warden) must trigger via the generic pipeline!
    let snap = solo.view().unwrap().snapshot.unwrap();
    let stack = array(&snap["stack"]);
    assert_eq!(stack.len(), 2, "Both Soul Warden and Essence Warden trigger through the generic WheneverAnotherCreatureEnters pipeline without hardcoded card name checks");
}

// Scenario 9: Full regressions (illegal attacks, blockers, SBAs, layer system)
#[test]
fn test_duels_63_scenario_9_full_regressions() {
    let p0_deck = custom_deck(
        0,
        vec![
            ("Forest", "Land", ""),
            ("Grizzly Bears", "Creature — Bear", "{1}{G}"),
        ],
    );
    let p1_deck = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![p0_deck, p1_deck], vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(p0).unwrap();

    let forest = ensure_card_in_hand(&mut solo, "Forest");
    let bears = ensure_card_in_hand(&mut solo, "Grizzly Bears");
    advance_until_seat_active_main(&mut solo, p0);

    solo.act(Action::Place {
        cards: vec![forest, bears],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    // Tap bears before combat
    solo.act(Action::Tap {
        cards: vec![bears],
        value: true,
    })
    .unwrap();

    // Advance to combat
    solo.act(Action::Advance).unwrap();

    // 1. Illegal attack with non-creature land MUST fail
    let res_land = solo.act(Action::Attack {
        cards: vec![forest],
        player: Some(p1),
    });
    assert!(res_land.is_err(), "CR 508.1a: Land cannot attack");

    // 2. Illegal attack with tapped creature MUST fail
    let res_tapped = solo.act(Action::Attack {
        cards: vec![bears],
        player: Some(p1),
    });
    assert!(
        res_tapped.is_err(),
        "CR 508.1a: Tapped creature cannot attack"
    );

    // 3. SBA: Player life at 0 eliminates player
    solo.act(Action::Life { delta: -40 }).unwrap();
    let snap = solo.view().unwrap().snapshot.unwrap();
    assert!(
        snap["players"][0]["conceded"].as_bool().unwrap(),
        "CR 704.5a: 0 life eliminates player via SBA"
    );
}

#[test]
fn test_p0_opening_phase_advances_out_of_untap_for_active_human() {
    let mut solo = Solo::start((0..2).map(deck).collect(), vec![1]).unwrap();
    let p0 = solo.seats()[0];
    solo.game.active = Some(p0);
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.act(Action::Advance).unwrap();
    let snap = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap["stage"], "playing");
    assert_ne!(
        snap["phase"], "untap",
        "CR 502.4: Game must not remain trapped in Untap step with priority null"
    );
    assert!(snap["priority"].is_string() || snap["phase"] == "main" || snap["phase"] == "upkeep");
}

#[test]
fn test_p0_scenario_1_human_keeps_7_bot_keeps_7() {
    let mut solo = Solo::start((0..2).map(deck).collect(), vec![1]).unwrap();
    let initial = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(initial["stage"], "opening");
    assert_eq!(initial["players"][1]["kept"], true, "Bot must have kept");
    assert_eq!(initial["players"][0]["kept"], false, "Human starts unkept");
    assert_eq!(initial["hand"].as_array().unwrap().len(), 7);

    // Human keeps 7 cards
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    let snap = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap["stage"], "playing", "Must transition to playing");
    assert_eq!(snap["players"][0]["kept"], true);
    assert_eq!(snap["players"][1]["kept"], true);
    let active_id = solo.game.active.unwrap();
    solo.switch(active_id).unwrap();
    solo.act(Action::Advance).unwrap();
    assert_ne!(solo.view().unwrap().snapshot.unwrap()["phase"], "untap");
}

#[test]
fn test_p0_scenario_2_human_mulligans_then_keeps_bot_keeps() {
    let mut solo = Solo::start((0..2).map(deck).collect(), vec![1]).unwrap();
    // Human mulligans
    solo.act(Action::Mulligan).unwrap();
    let snap_mull = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap_mull["stage"], "opening");
    assert_eq!(
        snap_mull["bottom_due"], 1,
        "1v1 duel has 0 free mulligans, so bottom_due is 1 on first mulligan"
    );
    assert_eq!(
        snap_mull["hand"].as_array().unwrap().len(),
        7,
        "London mulligan draws 7 cards"
    );

    // Human bottoms 1 card and keeps 6 cards
    let bottom_card_id = snap_mull["hand"][0]["id"].as_str().unwrap().to_string();
    let card_uuid = Id::parse_str(&bottom_card_id).unwrap();
    solo.act(Action::Keep {
        bottom: vec![card_uuid],
    })
    .unwrap();

    let snap_kept = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap_kept["stage"], "playing");
    assert_eq!(snap_kept["players"][0]["kept"], true);
    assert_eq!(snap_kept["players"][1]["kept"], true);
    assert_eq!(
        snap_kept["hand"].as_array().unwrap().len(),
        6,
        "Human hand size is 6 after bottoming 1"
    );
}

#[test]
fn test_p0_scenario_3_bot_mulligans_then_keeps_human_keeps() {
    let p0_deck = (0..1).map(deck).next().unwrap();
    let make_card =
        |name: &str, type_line: &str, mana_cost: &str, commander: bool, copies: u16| DeckCard {
            info: Arc::new(CardInfo {
                name: name.to_string(),
                printing: Some(Id::new_v4()),
                image: None,
                oracle: Some(name.to_string()),
                edition: None,
                type_line: Some(type_line.to_string()),
                power: Some("2".into()),
                toughness: Some("2".into()),
                mana_cost: Some(mana_cost.to_string()),
                loyalty: None,
                ..Default::default()
            }),
            copies,
            commander,
        };
    let p1_no_lands = Setup {
        name: "Bot 1".into(),
        color: 1,
        deck: vec![
            make_card("Commander 1", "Legendary Creature", "{2}{G}", true, 1),
            make_card("Grizzly Bears", "Creature - Bear", "{1}{G}", false, 99),
        ],
    };
    let mut solo = Solo::start(vec![p0_deck, p1_no_lands], vec![1]).unwrap();
    let initial = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        solo.game.players[1].mulligans, 1,
        "Bot must have taken a mulligan due to 0 lands"
    );
    assert_eq!(
        initial["players"][1]["kept"], true,
        "Bot must have kept its second hand"
    );

    // Human keeps
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    let snap = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap["stage"], "playing");
}

#[test]
fn test_p0_scenario_4_both_mulligan_then_keep() {
    let mut solo = Solo::start((0..2).map(deck).collect(), vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];

    // Both players mulligan once
    solo.switch(p0).unwrap();
    solo.act(Action::Mulligan).unwrap();
    solo.switch(p1).unwrap();
    solo.act(Action::Mulligan).unwrap();

    let snap_mid = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap_mid["stage"], "opening");

    // Both bottom 1 card and keep
    let h1_bot_id = snap_mid["hand"][0]["id"].as_str().unwrap().to_string();
    solo.act(Action::Keep {
        bottom: vec![Id::parse_str(&h1_bot_id).unwrap()],
    })
    .unwrap();

    // Now P1 kept, but P0 has not kept yet -> stage still opening
    assert_eq!(solo.view().unwrap().snapshot.unwrap()["stage"], "opening");

    // P0 keeps
    solo.switch(p0).unwrap();
    let snap_p0 = solo.view().unwrap().snapshot.unwrap();
    let h0_bot_id = snap_p0["hand"][0]["id"].as_str().unwrap().to_string();
    solo.act(Action::Keep {
        bottom: vec![Id::parse_str(&h0_bot_id).unwrap()],
    })
    .unwrap();

    let snap_final = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        snap_final["stage"], "playing",
        "Both kept after mulligan -> stage transitions to playing"
    );
}

#[test]
fn test_p0_scenario_5_three_players_different_order() {
    let mut solo = Solo::start((0..3).map(deck).collect(), vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];
    let p2 = solo.seats()[2];
    let initial = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(initial["stage"], "opening");
    assert_eq!(
        solo.game.free_mulligans(),
        1,
        "CR 103.5c: First mulligan in 3-player is free"
    );

    // P2 keeps first (7 cards, 0 mulligans)
    solo.switch(p2).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    assert_eq!(solo.view().unwrap().snapshot.unwrap()["stage"], "opening");

    // P1 mulligans once (free: bottom_due = 0)
    solo.switch(p1).unwrap();
    solo.act(Action::Mulligan).unwrap();
    let snap_p1 = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        snap_p1["bottom_due"], 0,
        "CR 103.5c free mulligan requires 0 bottoms"
    );
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    let snap2 = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        snap2["stage"], "opening",
        "Game must still be in Opening while P0 has not kept"
    );

    // P0 keeps last
    solo.switch(p0).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    let snap_play = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        snap_play["stage"], "playing",
        "Game must transition to Playing when all 3 players kept"
    );
    let active_id = solo.game.active.unwrap();
    solo.switch(active_id).unwrap();
    solo.act(Action::Advance).unwrap();
    assert_ne!(solo.view().unwrap().snapshot.unwrap()["phase"], "untap");
}

#[test]
fn test_p0_scenario_6_four_players_async_confirms() {
    let mut solo = Solo::start((0..4).map(deck).collect(), vec![]).unwrap();
    let p0 = solo.seats()[0];
    let p1 = solo.seats()[1];
    let p2 = solo.seats()[2];
    let p3 = solo.seats()[3];
    assert_eq!(solo.view().unwrap().snapshot.unwrap()["stage"], "opening");

    // Confirm in reverse order: P3, P1, P2, P0
    solo.switch(p3).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    assert_eq!(solo.view().unwrap().snapshot.unwrap()["stage"], "opening");

    solo.switch(p1).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    assert_eq!(solo.view().unwrap().snapshot.unwrap()["stage"], "opening");

    solo.switch(p2).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    assert_eq!(solo.view().unwrap().snapshot.unwrap()["stage"], "opening");

    // 4th player confirms
    solo.switch(p0).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    let snap_play = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        snap_play["stage"], "playing",
        "Game transitions to Playing as soon as 4th player keeps"
    );
    let active_id = solo.game.active.unwrap();
    solo.switch(active_id).unwrap();
    solo.act(Action::Advance).unwrap();
    assert_ne!(solo.view().unwrap().snapshot.unwrap()["phase"], "untap");
}

#[test]
fn test_chandra_torch_of_defiance_loyalty_abilities_and_effects() {
    let setup0 = custom_deck(
        0,
        vec![(
            "Chandra, Torch of Defiance",
            "Legendary Planeswalker - Chandra",
            "{2}{R}{R}",
        )],
    );
    let setup1 = custom_deck(1, vec![]);
    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let p0 = solo.seats[0];
    setup_active_seat_with_lands(&mut solo, p0, 4);
    let chandra_id = ensure_card_in_hand(&mut solo, "Chandra, Torch of Defiance");

    // Place Chandra on battlefield
    solo.act(Action::Place {
        cards: vec![chandra_id],
        position: Position { x: 100, y: 100 },
        pile: false,
    })
    .unwrap();

    let snap = solo.view().unwrap().snapshot.unwrap();
    let bf = snap["battlefield"].as_array().unwrap();
    let chandra = bf
        .iter()
        .find(|c| c["id"] == chandra_id.to_string())
        .unwrap();

    assert_eq!(
        chandra["counters"]["loyalty"].as_i64().unwrap(),
        4,
        "Chandra starts with 4 loyalty"
    );
    assert_eq!(chandra["info"]["rules_supported"].as_bool().unwrap(), true);
    let abilities = chandra["info"]["loyalty_abilities"].as_array().unwrap();
    assert_eq!(abilities.len(), 4, "Chandra has 4 loyalty abilities");
    assert_eq!(abilities[0]["cost"].as_i64().unwrap(), 1);
    assert_eq!(abilities[1]["cost"].as_i64().unwrap(), 1);
    assert_eq!(abilities[2]["cost"].as_i64().unwrap(), -3);
    assert_eq!(abilities[3]["cost"].as_i64().unwrap(), -7);

    // Test +1 ability B: adds {R}{R}
    solo.act(Action::ActivateLoyalty {
        card: chandra_id,
        ability_index: 1,
        target: None,
    })
    .unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Pass).unwrap();
    solo.switch(p0).unwrap();
    solo.act(Action::Resolve {
        to: To::Graveyard,
        countered: false,
    })
    .unwrap();

    let snap2 = solo.view().unwrap().snapshot.unwrap();
    let chandra2 = snap2["battlefield"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == chandra_id.to_string())
        .unwrap();
    assert_eq!(
        chandra2["counters"]["loyalty"].as_i64().unwrap(),
        5,
        "Chandra now has 5 loyalty"
    );
    let p0_state = snap2["players"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == p0.to_string())
        .unwrap();
    assert_eq!(
        p0_state["mana_pool"]["red"].as_i64().unwrap(),
        2,
        "Chandra +1 added 2 red mana"
    );
}

#[test]
fn test_duels_71_e2e_full_game_play_flow() {
    let setup0 = custom_deck(
        0,
        vec![
            ("Forest", "Basic Land — Forest", ""),
            ("Llanowar Elves", "Creature — Elf Druid", "{G}"),
        ],
    );
    let setup1 = custom_deck(
        1,
        vec![
            ("Forest", "Basic Land — Forest", ""),
            ("Llanowar Elves", "Creature — Elf Druid", "{G}"),
        ],
    );

    let mut solo = Solo::start(vec![setup0, setup1], vec![]).unwrap();

    // 1. Opening phase: London Mulligan keep for both players
    solo.act(Action::Keep { bottom: vec![] }).unwrap();
    solo.switch(solo.seats[1]).unwrap();
    solo.act(Action::Keep { bottom: vec![] }).unwrap();

    let snap_start = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        snap_start["stage"], "playing",
        "Stage transitions to playing after mulligan keep"
    );

    let p0 = solo.seats[0];
    let p1 = solo.seats[1];
    solo.switch(p0).unwrap();

    // 2. Advance to Main phase of turn 1
    advance_to_main(&mut solo);
    let snap_main = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(snap_main["phase"], "main", "Player 0 is in main phase");

    // 3. Play land (Forest) onto battlefield (CR 305)
    let forest_id = ensure_card_in_hand(&mut solo, "Forest");
    solo.act(Action::Place {
        cards: vec![forest_id],
        position: Position { x: 50, y: 50 },
        pile: false,
    })
    .unwrap();

    let snap_land = solo.view().unwrap().snapshot.unwrap();
    let on_bf = array(&snap_land["battlefield"])
        .into_iter()
        .any(|c| c["id"] == forest_id.to_string());
    assert!(on_bf, "Forest is successfully placed on battlefield");

    // 4. Tap Forest for green mana
    solo.act(Action::ActivateMana { card: forest_id }).unwrap();
    let snap_tap = solo.view().unwrap().snapshot.unwrap();
    let forest_card = array(&snap_tap["battlefield"])
        .into_iter()
        .find(|c| c["id"] == forest_id.to_string())
        .unwrap();
    assert_eq!(
        forest_card["tapped"].as_bool().unwrap(),
        true,
        "Forest is tapped for mana"
    );

    // 5. Cast Llanowar Elves onto the stack (CR 601)
    let elves_id = ensure_card_in_hand(&mut solo, "Llanowar Elves");
    solo.act(Action::Cast {
        card: elves_id,
        target: "".into(),
    })
    .unwrap();

    let snap_cast = solo.view().unwrap().snapshot.unwrap();
    let stack_items = array(&snap_cast["stack"]);
    assert_eq!(
        stack_items.len(),
        1,
        "Llanowar Elves is placed on the stack"
    );

    // 6. Pass priority and resolve stack (CR 117.4)
    for _ in 0..solo.seats.len() {
        let snap = solo.view().unwrap().snapshot.unwrap();
        if snap["resolving"].as_bool().unwrap_or(false) {
            break;
        }
        let prio = id(&snap["priority"]);
        solo.switch(prio).unwrap();
        solo.act(Action::Pass).unwrap();
    }
    let caster = id(&solo.view().unwrap().snapshot.unwrap()["stack"][0]["actor"]);
    solo.switch(caster).unwrap();
    solo.act(Action::Resolve {
        to: To::Battlefield,
        countered: false,
    })
    .unwrap();

    let snap_resolved = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        array(&snap_resolved["stack"]).len(),
        0,
        "Stack is empty after resolution"
    );
    let elves_on_bf = array(&snap_resolved["battlefield"])
        .into_iter()
        .any(|c| c["id"] == elves_id.to_string());
    assert!(elves_on_bf, "Llanowar Elves has entered the battlefield");

    // 7. Complete turn progression
    advance_until_seat_active_main(&mut solo, p1);
    let snap_next = solo.view().unwrap().snapshot.unwrap();
    assert_eq!(
        id(&snap_next["active"]),
        p1,
        "Turn has successfully passed to Player 1"
    );
}
