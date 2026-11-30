use super::*;

#[tokio::test]
#[ignore = "requires the standalone relay listening on loopback"]
async fn online_bridge_uses_real_relay_and_fixed_proxy_destination() {
    let Ok(endpoint) = std::env::var("MANATECA_TEST_RELAY_URL") else {
        panic!("set the isolated relay URL");
    };
    let proxy = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let proxy_port = proxy.local_addr().unwrap().port();
    let guest_port = StdListener::bind((Ipv4Addr::LOCALHOST, 0))
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let credential = "a".repeat(64);
    let table = Uuid::new_v4();
    let password = Uuid::new_v4();
    let (host, invite) = host_online(
        &endpoint,
        2,
        table,
        password,
        credential.clone(),
        proxy_port,
    )
    .await
    .unwrap();
    assert_eq!(
        short_online_code(&invite.invitation).as_deref(),
        Some(invite.invitation.as_str())
    );
    let entered = format!(" {} ", invite.invitation.to_ascii_lowercase());
    let (_guest, authorized) = join_online(&endpoint, &entered, guest_port).await.unwrap();
    assert_eq!(authorized.table_id, table);
    assert_eq!(authorized.password, password);
    assert_eq!(authorized.token, credential);
    // The first pipe was the credential probe. Only the second can reach the proxy.
    assert!(timeout(Duration::from_millis(100), proxy.accept())
        .await
        .is_err());
    let mut client = TcpStream::connect((Ipv4Addr::LOCALHOST, guest_port))
        .await
        .unwrap();
    client.write_all(b"command").await.unwrap();
    let (mut server, _) = timeout(Duration::from_secs(5), proxy.accept())
        .await
        .unwrap()
        .unwrap();
    let mut bytes = [0; 7];
    timeout(Duration::from_secs(5), server.read_exact(&mut bytes))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(&bytes, b"command");
    server.write_all(b"game").await.unwrap();
    let mut response = [0; 4];
    timeout(Duration::from_secs(5), client.read_exact(&mut response))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(&response, b"game");
    drop(host);
    assert!(matches!(
        timeout(Duration::from_secs(5), client.read_u8()).await,
        Ok(Err(_))
    ));
}

#[test]
fn room_code_is_dictatable_and_probes_are_bounded() {
    assert_eq!(
        normalize_lan_code("o1k2-abcd-xyz9").as_deref(),
        Some("01K2ABCDXYZ9")
    );
    assert!(normalize_lan_code("MTG-7K42").is_none());
    let now = Instant::now();
    let mut limits = discovery::ProbeLimits::new(now);
    let ip = "192.168.0.2".parse().unwrap();
    assert!((0..24).all(|_| limits.allow(ip, now)));
    assert!(!limits.allow(ip, now));
    assert!(limits.allow("192.168.0.3".parse().unwrap(), now));
    assert!(limits.allow(ip, now + Duration::from_secs(10)));
}

#[test]
fn only_private_lan_and_vpn_addresses_are_permitted() {
    for ip in ["10.1.2.3", "172.16.0.1", "192.168.1.2", "100.100.3.1"] {
        assert!(permitted(ip.parse().unwrap()), "{ip}");
    }
    for ip in [
        "0.0.0.0",
        "127.0.0.1",
        "8.8.8.8",
        "224.1.2.3",
        "100.128.3.1",
    ] {
        assert!(!permitted(ip.parse().unwrap()), "{ip}");
    }
}

#[tokio::test]
async fn pinned_room_authentication_and_bidirectional_forwarding() {
    let local = Ipv4Addr::LOCALHOST;
    let proxy = TcpListener::bind((local, 0)).await.unwrap();
    let port = proxy.local_addr().unwrap().port();
    let echo = tokio::spawn(async move {
        let (mut stream, _) = proxy.accept().await.unwrap();
        let mut data = [0; 4];
        stream.read_exact(&mut data).await.unwrap();
        assert_eq!(&data, b"game");
        stream.write_all(b"view").await.unwrap();
    });
    let token = "a".repeat(64);
    let table = Uuid::new_v4();
    let password = Uuid::new_v4();
    let (host, hosted) = host_at(
        SocketAddrV4::new(local, 0),
        table,
        password,
        token.clone(),
        port,
        None,
    )
    .unwrap();
    let invite: Invitation = serde_json::from_slice(
        &URL_SAFE_NO_PAD
            .decode(hosted.invitation.strip_prefix(PREFIX).unwrap())
            .unwrap(),
    )
    .unwrap();
    let tls = connector(&invite).unwrap();
    let bad_key = hmac::Key::new(hmac::HMAC_SHA256, &[7; 32]);
    assert!(connect(invite.address, &tls, &bad_key, PROBE)
        .await
        .is_err());
    let raw = TcpStream::connect(invite.address).await.unwrap();
    let mut raw = raw;
    raw.write_all(b"invalid handshake").await.unwrap();
    let mut buffer = [0; 64];
    assert!(timeout(TIMEOUT, raw.read(&mut buffer)).await.is_ok());
    let other = rcgen::generate_simple_self_signed(vec![NAME.into()]).unwrap();
    let lan_code = invite.lan_code();
    let wrong = Invitation {
        certificate: other.cert.der().to_vec(),
        ..invite
    };
    assert_ne!(
        wrong.lan_code(),
        lan_code,
        "A shared LAN code must pin the original certificate"
    );
    assert!(
        connect(wrong.address, &connector(&wrong).unwrap(), &bad_key, PROBE)
            .await
            .is_err()
    );
    let invite = Invitation {
        certificate: invite.certificate,
        ..wrong
    };
    let address = invite.address;
    let local_probe = StdListener::bind((local, 0)).unwrap();
    let guest_port = local_probe.local_addr().unwrap().port();
    drop(local_probe);
    let (guest_bridge, guest) = join_invite(invite, guest_port).await.unwrap();
    assert_eq!(guest.token, token);
    assert_eq!(guest.table_id, table);
    assert_eq!(guest.password, password);
    let mut client = TcpStream::connect((local, guest_port)).await.unwrap();
    client.write_all(b"game").await.unwrap();
    let mut reply = [0; 4];
    timeout(TIMEOUT, client.read_exact(&mut reply))
        .await
        .unwrap()
        .unwrap();
    assert_eq!(&reply, b"view");
    echo.await.unwrap();
    drop(guest_bridge);
    drop(host);
    for _ in 0..30 {
        if TcpStream::connect(address).await.is_err() {
            return;
        }
        tokio::task::yield_now().await;
    }
    panic!("Private listener remained open");
}
