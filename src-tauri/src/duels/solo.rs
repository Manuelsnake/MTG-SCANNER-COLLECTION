use super::{
    game::{
        is_basic_land, is_land, is_passage_or_fetch, parse_mana_cost_cmc, Action, Game, Id, Phase,
        Position, Result, Setup, Stage, To, Zone,
    },
    network::Update,
};

pub struct Solo {
    setups: Vec<Setup>,
    pub(crate) game: Game,
    pub(crate) seats: Vec<Id>,
    controlled: Id,
    pub(crate) bot_seats: Vec<Id>,
    pub(crate) bot_indices: Vec<usize>,
}

impl Solo {
    pub fn start(setups: Vec<Setup>, bot_indices: Vec<usize>) -> Result<Self> {
        if !(2..=4).contains(&setups.len()) {
            return Err("Scegli da due a quattro partecipanti.".into());
        }
        let seats: Vec<_> = setups.iter().map(|_| Id::new_v4()).collect();
        let controlled = seats[0];
        let mut game = Game::new(controlled, setups[0].clone())?;
        for (&seat, setup) in seats.iter().zip(&setups).skip(1) {
            game.join(seat, setup.clone())?;
        }
        for &seat in &seats {
            game.act(seat, Action::Ready { value: true })?;
        }
        game.act(controlled, Action::Start)?;

        let bot_seats: Vec<Id> = bot_indices
            .iter()
            .filter_map(|&idx| seats.get(idx).copied())
            .collect();

        let mut solo = Self {
            setups,
            game,
            seats,
            controlled,
            bot_seats,
            bot_indices,
        };
        solo.process_bots_and_autopass();
        Ok(solo)
    }

    #[allow(dead_code)]
    pub fn is_bot(&self, player: Id) -> bool {
        self.bot_seats.contains(&player)
    }

    #[allow(dead_code)]
    pub fn seats(&self) -> &[Id] {
        &self.seats
    }

    #[allow(dead_code)]
    pub fn game_mut(&mut self) -> &mut Game {
        &mut self.game
    }

    pub fn view(&self) -> Result<Update> {
        Update::from_view(self.game.view(self.controlled)?)
    }

    pub fn switch(&mut self, player: Id) -> Result<Update> {
        if !self.seats.contains(&player) {
            return Err("Posto non disponibile in questa prova.".into());
        }
        self.controlled = player;
        self.view()
    }

    pub fn act(&mut self, action: Action) -> Result<Update> {
        self.game.act(self.controlled, action)?;
        self.game.process_auto_pass();
        self.process_bots_and_autopass();
        self.view()
    }

    pub fn reset(&mut self) -> Result<Update> {
        *self = Self::start(self.setups.clone(), self.bot_indices.clone())?;
        self.view()
    }

    pub fn process_bots_and_autopass(&mut self) {
        let mut loop_count = 0;
        while loop_count < 64 {
            loop_count += 1;
            if self.game.stage == Stage::Opening {
                let mut bot_acted = false;
                for &bot in &self.bot_seats {
                    if let Ok(seat_idx) = self.game.seat(bot) {
                        let seat = &self.game.players[seat_idx];
                        if !seat.public.kept && !seat.public.conceded {
                            let lands_in_hand = self
                                .game
                                .cards
                                .values()
                                .filter(|c| {
                                    c.owner == bot && c.zone == Zone::Hand && is_land(&c.info)
                                })
                                .count();
                            let mulligans = seat.mulligans;
                            if lands_in_hand == 0 && mulligans == 0 {
                                let _ = self.game.act(bot, Action::Mulligan);
                                bot_acted = true;
                                break;
                            } else {
                                let bottom_due = self.game.bottom_due(seat);
                                let mut bottom = Vec::new();
                                if bottom_due > 0 {
                                    let mut non_lands: Vec<_> = self
                                        .game
                                        .cards
                                        .values()
                                        .filter(|c| {
                                            c.owner == bot
                                                && c.zone == Zone::Hand
                                                && !is_land(&c.info)
                                        })
                                        .map(|c| c.id)
                                        .collect();
                                    for id in non_lands.drain(..bottom_due.min(non_lands.len())) {
                                        bottom.push(id);
                                    }
                                }
                                let _ = self.game.act(bot, Action::Keep { bottom });
                                bot_acted = true;
                                break;
                            }
                        }
                    }
                }
                if bot_acted {
                    continue;
                }
                break;
            }

            if self.game.stage != Stage::Playing {
                break;
            }

            // Handle pending decisions for bots (Rhystic Study, targets, choices)
            if let Some(decision) = self.game.pending_decision.clone() {
                if self.bot_seats.contains(&decision.player) {
                    let choice = if decision.context.starts_with("rhystic_pay:") {
                        let pool_total = self
                            .game
                            .seat(decision.player)
                            .map(|idx| self.game.players[idx].public.mana_pool.total())
                            .unwrap_or(0);
                        let lands_count = self
                            .game
                            .cards
                            .values()
                            .filter(|c| {
                                c.controller == decision.player
                                    && c.zone == Zone::Battlefield
                                    && !c.tapped
                                    && is_land(&c.info)
                            })
                            .count();
                        if (pool_total as usize) + lands_count > 0 {
                            "pay_1".to_string()
                        } else {
                            "decline".to_string()
                        }
                    } else if decision.context.starts_with("rhystic_draw:") {
                        "draw".to_string()
                    } else {
                        decision
                            .options
                            .first()
                            .map(|o| o.id.clone())
                            .unwrap_or_default()
                    };
                    let _ = self.game.act(
                        decision.player,
                        Action::DecisionChoice {
                            decision_id: decision.id,
                            choice,
                        },
                    );
                    continue;
                }
                break;
            }

            // Resolving stack
            if self.game.resolving {
                if let Some(item) = self.game.stack.last().cloned() {
                    // Check if top stack item is a passage/fetchland
                    let is_fetch = item.card.map_or(false, |cid| {
                        self.game
                            .cards
                            .get(&cid)
                            .map_or(false, |c| is_passage_or_fetch(&c.info))
                    });

                    if is_fetch {
                        if self.bot_seats.contains(&item.actor) {
                            let basic_land = self
                                .game
                                .cards
                                .values()
                                .find(|c| {
                                    c.owner == item.actor
                                        && c.zone == Zone::Library
                                        && is_basic_land(&c.info)
                                })
                                .map(|c| c.id);
                            let _ = self
                                .game
                                .act(item.actor, Action::ResolvePassage { basic_land });
                            continue;
                        } else {
                            // Human player fetches interactively via modal
                            break;
                        }
                    }

                    // In bot matches, auto-resolve when all players passed priority (CR 117.4)
                    if !self.bot_seats.is_empty() {
                        let to = if let Some(cid) = item.card {
                            let cinfo = self
                                .game
                                .cards
                                .get(&cid)
                                .map(|c| c.info.clone())
                                .unwrap_or_default();
                            let tline = cinfo.type_line.as_deref().unwrap_or("").to_lowercase();
                            if tline.contains("instant")
                                || tline.contains("istantaneo")
                                || tline.contains("sorcery")
                                || tline.contains("stregoneria")
                            {
                                To::Graveyard
                            } else {
                                To::Battlefield
                            }
                        } else {
                            To::Graveyard
                        };

                        let _ = self.game.act(
                            item.actor,
                            Action::Resolve {
                                to,
                                countered: false,
                            },
                        );
                        continue;
                    }
                }
                break;
            }

            // Priority check
            if let Some(priority_actor) = self.game.priority {
                if self.bot_seats.contains(&priority_actor) {
                    let is_active = self.game.active == Some(priority_actor);
                    if is_active
                        && (self.game.phase == Phase::Main || self.game.phase == Phase::SecondMain)
                    {
                        // 1. Play Land if not yet played this turn
                        let land_in_hand = self
                            .game
                            .cards
                            .values()
                            .find(|c| {
                                c.owner == priority_actor
                                    && c.zone == Zone::Hand
                                    && is_land(&c.info)
                            })
                            .cloned();
                        let land_already_played =
                            self.game.land_played_turn == Some((priority_actor, self.game.turn));
                        if let Some(land) = land_in_hand {
                            if !land_already_played {
                                let _ = self.game.act(
                                    priority_actor,
                                    Action::Place {
                                        cards: vec![land.id],
                                        position: Position { x: 50, y: 35 },
                                        pile: false,
                                    },
                                );
                                continue;
                            }
                        }

                        // 2. Activate Passage if any
                        let passage_on_field = self
                            .game
                            .cards
                            .values()
                            .find(|c| {
                                c.controller == priority_actor
                                    && c.zone == Zone::Battlefield
                                    && !c.tapped
                                    && is_passage_or_fetch(&c.info)
                            })
                            .cloned();
                        if let Some(passage) = passage_on_field {
                            let _ = self
                                .game
                                .act(priority_actor, Action::ActivatePassage { card: passage.id });
                            continue;
                        }

                        // 3. Cast spell
                        let untapped_lands: Vec<_> = self
                            .game
                            .cards
                            .values()
                            .filter(|c| {
                                c.controller == priority_actor
                                    && c.zone == Zone::Battlefield
                                    && is_land(&c.info)
                                    && !c.tapped
                            })
                            .map(|c| c.id)
                            .collect();
                        let castable_spell = self
                            .game
                            .cards
                            .values()
                            .find(|c| {
                                if c.owner != priority_actor || c.zone != Zone::Hand {
                                    return false;
                                }
                                if is_land(&c.info) {
                                    return false;
                                }
                                let cost_num =
                                    parse_mana_cost_cmc(c.info.mana_cost.as_deref().unwrap_or(""));
                                cost_num <= untapped_lands.len() && cost_num > 0
                            })
                            .cloned();

                        if let Some(spell) = castable_spell {
                            let cost_num =
                                parse_mana_cost_cmc(spell.info.mana_cost.as_deref().unwrap_or(""));
                            for &land_id in untapped_lands.iter().take(cost_num) {
                                let _ = self.game.act(
                                    priority_actor,
                                    Action::Tap {
                                        cards: vec![land_id],
                                        value: true,
                                    },
                                );
                            }
                            let _ = self.game.act(
                                priority_actor,
                                Action::Cast {
                                    card: spell.id,
                                    target: String::new(),
                                },
                            );
                            continue;
                        }
                    }

                    // Combat: Attack only with legal attackers verified by the engine (CR 508.1)
                    if is_active && self.game.phase == Phase::Combat {
                        let legal_attackers = self.game.legal_attackers(priority_actor);
                        let valid_attackers: Vec<_> = legal_attackers
                            .into_iter()
                            .filter(|&id| {
                                self.game
                                    .cards
                                    .get(&id)
                                    .map_or(false, |c| c.attacking.is_none())
                            })
                            .collect();
                        if !valid_attackers.is_empty() {
                            let _ = self.game.act(
                                priority_actor,
                                Action::Attack {
                                    cards: valid_attackers,
                                    player: Some(self.controlled),
                                },
                            );
                            continue;
                        }
                    }

                    // Pass priority
                    let _ = self.game.act(priority_actor, Action::Pass);
                    continue;
                } else {
                    // Human has priority
                    break;
                }
            } else if let Some(active) = self.game.active {
                if self.bot_seats.contains(&active) {
                    let _ = self.game.act(active, Action::Advance);
                    continue;
                } else {
                    break;
                }
            } else {
                break;
            }
        }
    }
}
