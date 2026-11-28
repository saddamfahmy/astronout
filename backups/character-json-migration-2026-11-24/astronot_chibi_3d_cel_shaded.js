        /**
         * ============================================================================
         * APLIKASI 3D ASTRONOT ANAK GEMOY (OUTLINED CEL-SHADED VECTOR EXPLAINER)
         * ============================================================================
         */

        let scene, camera, renderer, controls;
        let astronautGroup, headGroup, headVisualGroup, leftArmGroup, rightArmGroup, torsoGroup;
        const astronautArmSegments = { L: null, R: null };
        const astronautLegGroups = [];
        const astronautLegSegments = [];
        const astronautFootGroups = [];
        const astronautLimbRestRotations = new Map();
        let roomPointLight;
        let isIdleActive = true;
        let clock = new THREE.Clock();
        const bvhUi = {
            library: document.getElementById('bvh-library'),
            file: document.getElementById('bvh-file'),
            play: document.getElementById('bvh-play'),
            frame: document.getElementById('bvh-frame'),
            frameLabel: document.getElementById('bvh-frame-label'),
            status: document.getElementById('bvh-status'),
            bendArm: document.getElementById('bvh-bend-arm'),
            bendLeg: document.getElementById('bvh-bend-leg'),
            bendTorso: document.getElementById('bvh-bend-torso'),
            showSkeleton: document.getElementById('bvh-show-skeleton'),
            actorRotationScale: document.getElementById('bvh-actor-rotation-scale'),
            headRotationScale: document.getElementById('bvh-head-rotation-scale'),
            headPitchOffset: document.getElementById('bvh-head-pitch-offset'),
            footRotationScale: document.getElementById('bvh-foot-rotation-scale'),
            legLowering: document.getElementById('bvh-leg-lowering'),
            headDepthOffset: document.getElementById('bvh-head-depth-offset'),
            saveCalibration: document.getElementById('bvh-save-calibration'),
            calibrationStatus: document.getElementById('bvh-calibration-status')
        };
        const BEND_SETTINGS_KEY = 'bone-editor-bvh-three-bends-v1';
        const ASTRONAUT_HEAD_LOWERING = 0.08;
        const ASTRONAUT_HEAD_VISUAL_OFFSET = 0.88;
        let bvhData = null;
        let bvhAssignments = {};
        let bvhFrame = 0;
        let bvhTimer = null;
        let bvhScale = 1;
        let bvhInitialRoot = null;
        let bvhBasePose = null;
        let bvhBaseAlignment = null;
        let bvhSourceForward = new THREE.Vector3(0, 0, 1);
        let bvhHeadRestOffset = new THREE.Vector3(0, ASTRONAUT_HEAD_VISUAL_OFFSET, 0);
        let bvhBends = { arm: 30, leg: 30, torso: 30 };
        let astronautCalibration = {
            actorRotationScale: 1,
            headRotationScale: 0.75,
            headPitchOffsetDegrees: 12,
            footRotationScale: 0.15,
            legLowering: 0.05,
            headDepthOffsetMeters: 0
        };
        let bvhJointNamesByBone = new Map();
        let bvhBoneObjects = new Map();
        let bvhSkeleton = null;
        let bvhSkeletonHelper = null;
        let bvhNodesByName = new Map();

        // Posisi satu titik lampu tetap di dalam ruangan (dekat lampu atas/depan-kanan atas)
        const ROOM_LIGHT_POS = new THREE.Vector3(3.2, 4.8, 3.4);

        // Daftar panel ruangan (dinding, lantai, atap) untuk occlusion culling dinamis
        const roomPanels = [];

        // Posisi kamera awal
        const INITIAL_CAM_POS = new THREE.Vector3(0, 2.35, 6.8);
        const INITIAL_CAM_TARGET = new THREE.Vector3(0, 1.85, 0);

        const celShadedStyle = window.CelShaded.createStyle(THREE);
        const suitFabricTexture = celShadedStyle.suitFabricTexture;
        const visorTexture = celShadedStyle.visorTexture;
        const makeToonMat = (color, extraProperties = {}) =>
            celShadedStyle.makeToonMaterial(color, extraProperties);
        const addOutline = (
            mesh,
            scaleFactor = 1.06,
            color = window.CelShaded.DEFAULT_OUTLINE_COLOR,
            minScale = 1.03
        ) => celShadedStyle.addOutline(mesh, scaleFactor, color, minScale);

        /**
         * Memperbarui visibilitas panel ruangan secara real-time berdasarkan arah kamera
         * agar tidak menghalangi karakter saat diputar 360 derajat.
         */
        function updateRoomOcclusion() {
            if (!camera || !controls) return;
            const target = controls.target;
            const camVec = new THREE.Vector3().subVectors(camera.position, target);

            for (let i = 0; i < roomPanels.length; i++) {
                const panel = roomPanels[i];
                const dot = camVec.dot(panel.outwardNormal);
                panel.group.visible = dot < 0.25;
            }
        }

        /**
         * Membangun Ruangan 3D bergaya Outlined Cel-Shaded Vector
         */
        function buildRoom() {
            const roomGroup = new THREE.Group();
            const roomWidth = 11.5;
            const roomHeight = 7.2;
            const roomDepth = 10.5;
            const wallThickness = 0.25;

            const wallMat = makeToonMat(0x8c8ee6);
            const floorMat = makeToonMat(0x7375d4);
            const ceilingMat = makeToonMat(0x9b9df0);
            const trimMat = makeToonMat(0x6365c4);
            const deskMat = makeToonMat(0xffffff);
            const screenMat = new THREE.MeshBasicMaterial({ color: 0x29b6f6 });
            const rocketRed = makeToonMat(0xe53935);
            const rocketWhite = makeToonMat(0xffffff);
            const accentPink = makeToonMat(0xff6090);
            const accentGold = makeToonMat(0xffd54f);

            function createRoomPanel(group, outwardNormal) {
                roomGroup.add(group);
                roomPanels.push({ group, outwardNormal });
                return group;
            }

            // 1. LANTAI + KARPET BULAT
            const floorGroup = createRoomPanel(new THREE.Group(), new THREE.Vector3(0, -1, 0));
            const floorMesh = new THREE.Mesh(
                new THREE.BoxGeometry(roomWidth, wallThickness, roomDepth),
                floorMat
            );
            floorMesh.position.set(0, -wallThickness / 2, 0);
            addOutline(floorMesh, new THREE.Vector3(1.01, 1.15, 1.01));
            floorGroup.add(floorMesh);

            const rugOuter = new THREE.Mesh(
                new THREE.CylinderGeometry(2.35, 2.35, 0.05, 48),
                makeToonMat(0x6264c7)
            );
            rugOuter.position.set(0, 0.025, 0.1);
            addOutline(rugOuter, new THREE.Vector3(1.025, 1.4, 1.025));
            floorGroup.add(rugOuter);

            const rugInner = new THREE.Mesh(
                new THREE.CylinderGeometry(1.75, 1.75, 0.06, 48),
                makeToonMat(0x7e80e0)
            );
            rugInner.position.set(0, 0.032, 0.1);
            addOutline(rugInner, new THREE.Vector3(1.025, 1.35, 1.025));
            floorGroup.add(rugInner);

            // 2. ATAP RUANGAN
            const ceilingGroup = createRoomPanel(new THREE.Group(), new THREE.Vector3(0, 1, 0));
            const ceilingMesh = new THREE.Mesh(
                new THREE.BoxGeometry(roomWidth, wallThickness, roomDepth),
                ceilingMat
            );
            ceilingMesh.position.set(0, roomHeight + wallThickness / 2, 0);
            addOutline(ceilingMesh, new THREE.Vector3(1.01, 1.15, 1.01));
            ceilingGroup.add(ceilingMesh);

            const ceilingLamp = new THREE.Mesh(
                new THREE.CylinderGeometry(1.1, 1.3, 0.16, 32),
                new THREE.MeshBasicMaterial({ color: 0xfff8e1 })
            );
            ceilingLamp.position.set(0, roomHeight - 0.08, 0);
            addOutline(ceilingLamp, new THREE.Vector3(1.04, 1.25, 1.04));
            ceilingGroup.add(ceilingLamp);

            // 3. DINDING BELAKANG (-Z) DENGAN JENDELA LUAR ANGKASA
            const backWallGroup = createRoomPanel(new THREE.Group(), new THREE.Vector3(0, 0, -1));
            const backWall = new THREE.Mesh(
                new THREE.BoxGeometry(roomWidth, roomHeight, wallThickness),
                wallMat
            );
            backWall.position.set(0, roomHeight / 2, -roomDepth / 2);
            addOutline(backWall, new THREE.Vector3(1.01, 1.01, 1.15));
            backWallGroup.add(backWall);

            const baseBack = new THREE.Mesh(
                new THREE.BoxGeometry(roomWidth, 0.35, 0.32),
                trimMat
            );
            baseBack.position.set(0, 0.175, -roomDepth / 2 + 0.05);
            addOutline(baseBack, new THREE.Vector3(1.01, 1.12, 1.12));
            backWallGroup.add(baseBack);

            // Jendela Luar Angkasa Bulat
            const windowGroup = new THREE.Group();
            windowGroup.position.set(0, 3.6, -roomDepth / 2 + 0.16);
            backWallGroup.add(windowGroup);

            const frameRing = new THREE.Mesh(
                new THREE.TorusGeometry(1.75, 0.16, 16, 48),
                deskMat
            );
            addOutline(frameRing, 1.06);
            windowGroup.add(frameRing);

            const spaceBackdrop = new THREE.Mesh(
                new THREE.CircleGeometry(1.68, 48),
                new THREE.MeshBasicMaterial({ color: 0x251642 })
            );
            spaceBackdrop.position.z = -0.02;
            windowGroup.add(spaceBackdrop);

            const planet = new THREE.Mesh(
                new THREE.SphereGeometry(0.42, 24, 24),
                accentPink
            );
            planet.position.set(-0.75, 0.45, 0.08);
            addOutline(planet, 1.08);
            windowGroup.add(planet);

            const planetRing = new THREE.Mesh(
                new THREE.TorusGeometry(0.65, 0.045, 10, 32),
                accentGold
            );
            planetRing.position.copy(planet.position);
            planetRing.rotation.set(1.1, 0.4, 0.2);
            addOutline(planetRing, 1.12);
            windowGroup.add(planetRing);

            const moon = new THREE.Mesh(
                new THREE.SphereGeometry(0.28, 20, 20),
                makeToonMat(0xfff1c1)
            );
            moon.position.set(0.82, -0.45, 0.08);
            addOutline(moon, 1.09);
            windowGroup.add(moon);

            const starPositions = [
                [-0.2, 0.95], [0.55, 0.72], [-1.05, -0.35],
                [0.15, -0.85], [0.95, 0.25], [-0.45, -0.65]
            ];
            starPositions.forEach(([sx, sy], idx) => {
                const starSize = idx % 2 === 0 ? 0.07 : 0.045;
                const star = new THREE.Mesh(
                    new THREE.OctahedronGeometry(starSize, 0),
                    new THREE.MeshBasicMaterial({ color: idx % 2 === 0 ? 0xffd54f : 0xffffff })
                );
                star.position.set(sx, sy, 0.05);
                star.scale.set(1, 1, 0.2);
                windowGroup.add(star);
            });

            // 4. DINDING DEPAN (+Z)
            const frontWallGroup = createRoomPanel(new THREE.Group(), new THREE.Vector3(0, 0, 1));
            const frontWall = new THREE.Mesh(
                new THREE.BoxGeometry(roomWidth, roomHeight, wallThickness),
                wallMat
            );
            frontWall.position.set(0, roomHeight / 2, roomDepth / 2);
            addOutline(frontWall, new THREE.Vector3(1.01, 1.01, 1.15));
            frontWallGroup.add(frontWall);

            // 5. DINDING KIRI (-X) & MEJA KONSOL KOMPUTER
            const leftWallGroup = createRoomPanel(new THREE.Group(), new THREE.Vector3(-1, 0, 0));
            const leftWall = new THREE.Mesh(
                new THREE.BoxGeometry(wallThickness, roomHeight, roomDepth),
                wallMat
            );
            leftWall.position.set(-roomWidth / 2, roomHeight / 2, 0);
            addOutline(leftWall, new THREE.Vector3(1.15, 1.01, 1.01));
            leftWallGroup.add(leftWall);

            const consoleGroup = new THREE.Group();
            consoleGroup.position.set(-roomWidth / 2 + 1.05, 0, -1.6);
            leftWallGroup.add(consoleGroup);

            const deskBody = new THREE.Mesh(
                new THREE.BoxGeometry(1.5, 1.15, 2.6),
                deskMat
            );
            deskBody.position.y = 0.575;
            addOutline(deskBody, new THREE.Vector3(1.05, 1.06, 1.04));
            consoleGroup.add(deskBody);

            const monitor = new THREE.Mesh(
                new THREE.BoxGeometry(0.18, 0.85, 1.3),
                deskMat
            );
            monitor.position.set(-0.2, 1.75, 0);
            monitor.rotation.z = -0.12;
            addOutline(monitor, new THREE.Vector3(1.15, 1.06, 1.05));
            consoleGroup.add(monitor);

            const screen = new THREE.Mesh(
                new THREE.PlaneGeometry(1.12, 0.68),
                screenMat
            );
            screen.position.set(-0.1, 1.75, 0);
            screen.rotation.y = Math.PI / 2;
            screen.rotation.x = -0.12;
            consoleGroup.add(screen);

            // 6. DINDING KANAN (+X) & ROKET MINI PAJANGAN
            const rightWallGroup = createRoomPanel(new THREE.Group(), new THREE.Vector3(1, 0, 0));
            const rightWall = new THREE.Mesh(
                new THREE.BoxGeometry(wallThickness, roomHeight, roomDepth),
                wallMat
            );
            rightWall.position.set(roomWidth / 2, roomHeight / 2, 0);
            addOutline(rightWall, new THREE.Vector3(1.15, 1.01, 1.01));
            rightWallGroup.add(rightWall);

            const rocketGroup = new THREE.Group();
            rocketGroup.position.set(roomWidth / 2 - 1.35, 0, -2.0);
            rocketGroup.rotation.y = -0.45;
            rightWallGroup.add(rocketGroup);

            const rocketBody = new THREE.Mesh(
                new THREE.CylinderGeometry(0.45, 0.65, 1.65, 24),
                rocketWhite
            );
            rocketBody.position.y = 1.05;
            addOutline(rocketBody, new THREE.Vector3(1.07, 1.04, 1.07));
            rocketGroup.add(rocketBody);

            const rocketNose = new THREE.Mesh(
                new THREE.ConeGeometry(0.45, 0.85, 24),
                rocketRed
            );
            rocketNose.position.y = 2.3;
            addOutline(rocketNose, new THREE.Vector3(1.08, 1.07, 1.08));
            rocketGroup.add(rocketNose);

            for (let i = 0; i < 3; i++) {
                const angle = (i * Math.PI * 2) / 3;
                const fin = new THREE.Mesh(
                    new THREE.BoxGeometry(0.12, 0.65, 0.55),
                    rocketRed
                );
                fin.position.set(Math.cos(angle) * 0.65, 0.45, Math.sin(angle) * 0.65);
                fin.rotation.y = -angle;
                addOutline(fin, new THREE.Vector3(1.25, 1.08, 1.08));
                rocketGroup.add(fin);
            }

            scene.add(roomGroup);
            updateRoomOcclusion();
        }

        function buildChibiAstronaut() {
            astronautGroup = new THREE.Group();

            const suitWhite = makeToonMat(0xffffff, { map: suitFabricTexture });
            const suitLightTrim = makeToonMat(0xe6e8f8, { map: suitFabricTexture });
            const beltStrapMat = makeToonMat(0xff8a65, { map: suitFabricTexture });
            const beltBuckleMat = makeToonMat(0xffca28, { map: suitFabricTexture });
            const cuffRollMat = makeToonMat(0x5c6bc0, { map: suitFabricTexture });
            const pantRollMat = makeToonMat(0x4db6ac, { map: suitFabricTexture });
            const hingeCylinderMat = makeToonMat(0xff7043, { map: suitFabricTexture });
            const hingeSphereMat = makeToonMat(0xffd54f, { map: suitFabricTexture });
            const visorPurple = new THREE.MeshBasicMaterial({ map: visorTexture });
            const buttonBlue = new THREE.MeshBasicMaterial({ color: 0x29b6f6 });
            const backpackTrim = makeToonMat(0xdce0f5, { map: suitFabricTexture });

            const addPart = (
                parent,
                geometry,
                material,
                position,
                rotation,
                scale,
                outlineScale
            ) => {
                const mesh = new THREE.Mesh(geometry, material);
                if (position) mesh.position.set(...position);
                if (rotation) mesh.rotation.set(...rotation);
                if (scale) mesh.scale.set(...scale);
                if (outlineScale !== undefined) addOutline(mesh, outlineScale, 0x1e142b);
                parent.add(mesh);
                return mesh;
            };

            const createCalfBootGeometry = () => {
                const sections = [
                    { y: 0.02, radiusX: 0.19, radiusZ: 0.18, centerZ: 0 },
                    { y: -0.08, radiusX: 0.215, radiusZ: 0.2, centerZ: 0 },
                    { y: -0.2, radiusX: 0.22, radiusZ: 0.195, centerZ: 0.015 },
                    { y: -0.3, radiusX: 0.2, radiusZ: 0.185, centerZ: 0.025 },
                    { y: -0.36, radiusX: 0.22, radiusZ: 0.23, centerZ: 0.045 },
                    { y: -0.43, radiusX: 0.24, radiusZ: 0.29, centerZ: 0.08 },
                    { y: -0.5, radiusX: 0.23, radiusZ: 0.31, centerZ: 0.12 },
                    { y: -0.54, radiusX: 0.18, radiusZ: 0.28, centerZ: 0.13 },
                    { y: -0.56, radiusX: 0.01, radiusZ: 0.01, centerZ: 0.13 }
                ];
                const radialSegments = 32;
                const positions = [];
                const uvs = [];
                const indices = [];

                sections.forEach((section, row) => {
                    for (let segment = 0; segment <= radialSegments; segment++) {
                        const angle = (segment / radialSegments) * Math.PI * 2;
                        positions.push(
                            Math.cos(angle) * section.radiusX,
                            section.y,
                            section.centerZ + Math.sin(angle) * section.radiusZ
                        );
                        uvs.push(
                            segment / radialSegments,
                            row / (sections.length - 1)
                        );
                    }
                });

                for (let row = 0; row < sections.length - 1; row++) {
                    for (let segment = 0; segment < radialSegments; segment++) {
                        const top = row * (radialSegments + 1) + segment;
                        const nextTop = top + 1;
                        const bottom = top + radialSegments + 1;
                        const nextBottom = bottom + 1;
                        indices.push(top, nextTop, bottom, nextTop, nextBottom, bottom);
                    }
                }

                const topCenter = positions.length / 3;
                positions.push(0, sections[0].y, sections[0].centerZ);
                uvs.push(0.5, 0.5);
                const bottomCenter = positions.length / 3;
                const lastSection = sections[sections.length - 1];
                positions.push(0, lastSection.y, lastSection.centerZ);
                uvs.push(0.5, 0.5);
                for (let segment = 0; segment < radialSegments; segment++) {
                    indices.push(
                        topCenter,
                        segment + 1,
                        segment,
                        bottomCenter,
                        (sections.length - 1) * (radialSegments + 1) + segment,
                        (sections.length - 1) * (radialSegments + 1) + segment + 1
                    );
                }

                const geometry = new THREE.BufferGeometry();
                geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
                geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
                geometry.setIndex(indices);
                geometry.computeVertexNormals();
                return geometry;
            };
            const calfBootGeometry = createCalfBootGeometry();

            astronautLegGroups.length = 0;
            astronautLegSegments.length = 0;
            astronautFootGroups.length = 0;
            astronautLimbRestRotations.clear();
            [-0.34, 0.34].forEach(xPosition => {
                const hipGroup = new THREE.Group();
                hipGroup.position.set(xPosition, 0.8, 0);
                const thighGroup = new THREE.Group();
                hipGroup.add(thighGroup);
                addPart(
                    thighGroup,
                    new THREE.SphereGeometry(0.24, 20, 20),
                    suitWhite,
                    [0, 0, 0],
                    null,
                    [1.08, 0.92, 1.08],
                    1.08
                );
                addPart(
                    thighGroup,
                    new THREE.CylinderGeometry(0.26, 0.23, 0.31, 24),
                    suitWhite,
                    [0, -0.155, 0],
                    null,
                    null,
                    [1.11, 1.06, 1.11]
                );

                const shinGroup = new THREE.Group();
                shinGroup.position.y = -0.31;
                thighGroup.add(shinGroup);
                addPart(
                    shinGroup,
                    new THREE.SphereGeometry(0.22, 20, 20),
                    cuffRollMat,
                    [0, 0, 0],
                    null,
                    [1.08, 1, 1.08],
                    1.08
                );
                addPart(
                    shinGroup,
                    calfBootGeometry,
                    suitWhite,
                    null,
                    null,
                    null,
                    1.08
                );
                const footGroup = new THREE.Group();
                footGroup.position.set(0, -0.24, 0);
                shinGroup.add(footGroup);
                addPart(
                    footGroup,
                    new THREE.SphereGeometry(0.26, 24, 20),
                    suitLightTrim,
                    [0, -0.26, 0.12],
                    null,
                    [1.05, 0.32, 1.3],
                    [1.08, 1.35, 1.07]
                );
                astronautGroup.add(hipGroup);
                astronautLegGroups.push(hipGroup);
                astronautLegSegments.push({ hip: hipGroup, thigh: thighGroup, shin: shinGroup });
                astronautFootGroups.push(footGroup);
            });

            torsoGroup = new THREE.Group();
            torsoGroup.position.set(0, 1.28, 0);
            astronautGroup.add(torsoGroup);
            addPart(
                torsoGroup,
                new THREE.SphereGeometry(0.68, 32, 32),
                suitWhite,
                null,
                null,
                [1.04, 1.16, 0.96],
                1.06
            );
            addPart(
                torsoGroup,
                new THREE.TorusGeometry(0.46, 0.075, 14, 32),
                suitLightTrim,
                [0, 0.66, 0],
                [Math.PI / 2, 0, 0],
                null,
                1.1
            );
            addPart(
                torsoGroup,
                new THREE.CylinderGeometry(0.68, 0.7, 0.15, 32),
                beltStrapMat,
                [0, -0.14, 0],
                null,
                [1.04, 1, 0.96],
                [1.06, 1.18, 1.06]
            );
            addPart(
                torsoGroup,
                new THREE.BoxGeometry(0.54, 0.34, 0.22),
                beltBuckleMat,
                [0, -0.05, 0.64],
                null,
                null,
                [1.09, 1.13, 1.18]
            );
            addPart(
                torsoGroup,
                new THREE.CylinderGeometry(0.065, 0.065, 0.05, 20),
                buttonBlue,
                [0.11, -0.04, 0.75],
                [Math.PI / 2, 0, 0],
                null,
                [1.22, 1.35, 1.22]
            );
            addPart(
                torsoGroup,
                new THREE.BoxGeometry(0.03, 0.26, 0.04),
                celShadedStyle.getOutlineMaterial(0x1e142b),
                [-0.04, -0.05, 0.745]
            );

            const backpackGroup = new THREE.Group();
            backpackGroup.position.set(0, 0.08, -0.66);
            torsoGroup.add(backpackGroup);
            addPart(
                backpackGroup,
                new THREE.BoxGeometry(0.76, 0.92, 0.42),
                suitWhite,
                null,
                null,
                null,
                [1.07, 1.06, 1.12]
            );
            addPart(
                backpackGroup,
                new THREE.BoxGeometry(0.68, 0.16, 0.36),
                backpackTrim,
                [0, 0.5, 0],
                null,
                null,
                [1.08, 1.22, 1.13]
            );

            function createArm(isLeft) {
                const side = isLeft ? -1 : 1;
                const clavicleGroup = new THREE.Group();
                clavicleGroup.position.set(0, 0.4, 0);

                const upperArmGroup = new THREE.Group();
                upperArmGroup.position.set(side * 0.64, 0, 0);
                upperArmGroup.rotation.z = side * -0.22;
                clavicleGroup.add(upperArmGroup);
                addPart(
                    upperArmGroup,
                    new THREE.SphereGeometry(0.25, 20, 20),
                    suitWhite,
                    null,
                    null,
                    null,
                    1.11
                );
                addPart(
                    upperArmGroup,
                    new THREE.CylinderGeometry(0.21, 0.19, 0.35, 20),
                    suitWhite,
                    [side * 0.175, 0, 0],
                    [0, 0, Math.PI / 2],
                    null,
                    [1.13, 1.06, 1.13]
                );

                const lowerArmGroup = new THREE.Group();
                lowerArmGroup.position.set(side * 0.35, 0, 0);
                upperArmGroup.add(lowerArmGroup);
                addPart(
                    lowerArmGroup,
                    new THREE.SphereGeometry(0.19, 20, 20),
                    cuffRollMat,
                    [0, 0, 0],
                    null,
                    [1, 1.12, 1.16],
                    1.08
                );
                addPart(
                    lowerArmGroup,
                    new THREE.CylinderGeometry(0.19, 0.18, 0.32, 20),
                    suitWhite,
                    [side * 0.16, 0, 0],
                    [0, 0, Math.PI / 2],
                    null,
                    [1.13, 1.06, 1.13]
                );
                addPart(
                    lowerArmGroup,
                    new THREE.TorusGeometry(0.19, 0.048, 12, 24),
                    cuffRollMat,
                    [side * 0.32, 0, 0],
                    [0, Math.PI / 2, 0],
                    null,
                    1.15
                );

                const handGroup = new THREE.Group();
                handGroup.position.set(side * 0.32, 0, 0);
                lowerArmGroup.add(handGroup);
                addPart(
                    handGroup,
                    new THREE.SphereGeometry(0.22, 20, 20),
                    suitWhite,
                    [side * 0.07, -0.02, 0.02],
                    null,
                    [1.12, 0.96, 0.96],
                    1.11
                );
                return {
                    clavicle: clavicleGroup,
                    upper: upperArmGroup,
                    lower: lowerArmGroup,
                    hand: handGroup
                };
            }

            astronautArmSegments.L = createArm(true);
            astronautArmSegments.R = createArm(false);
            leftArmGroup = astronautArmSegments.L.clavicle;
            rightArmGroup = astronautArmSegments.R.clavicle;
            torsoGroup.add(leftArmGroup, rightArmGroup);

            headGroup = new THREE.Group();
            headGroup.position.set(
                0,
                2.66 - ASTRONAUT_HEAD_VISUAL_OFFSET - ASTRONAUT_HEAD_LOWERING,
                0.02
            );
            astronautGroup.add(headGroup);
            headVisualGroup = new THREE.Group();
            headVisualGroup.position.y = ASTRONAUT_HEAD_VISUAL_OFFSET;
            headGroup.add(headVisualGroup);
            const visorSphereRadius = 0.68;
            const visorPosition = [0, 0.03, 0.44];
            addPart(
                headVisualGroup,
                new THREE.SphereGeometry(0.88, 64, 64),
                suitWhite,
                null,
                null,
                null,
                1.052
            );
            const visorMesh = addPart(
                headVisualGroup,
                new THREE.SphereGeometry(visorSphereRadius, 64, 64),
                visorPurple,
                visorPosition,
                null,
                null,
                1.045
            );
            const visorShadow = new THREE.Mesh(
                new THREE.SphereGeometry(visorSphereRadius * 0.996, 64, 64),
                new THREE.MeshBasicMaterial({
                    color: 0x0b0314,
                    transparent: true,
                    opacity: 0.35,
                    side: THREE.BackSide
                })
            );
            visorShadow.position.copy(visorMesh.position);
            headVisualGroup.add(visorShadow);

            const arcCurve = new THREE.CatmullRomCurve3([
                new THREE.Vector3(-0.42, 0.14, 0.44 + visorSphereRadius * 0.72),
                new THREE.Vector3(-0.36, 0.34, 0.44 + visorSphereRadius * 0.76),
                new THREE.Vector3(-0.2, 0.46, 0.44 + visorSphereRadius * 0.78),
                new THREE.Vector3(0.01, 0.5, 0.44 + visorSphereRadius * 0.8)
            ]);
            const arcHighlight = new THREE.Mesh(
                new THREE.TubeGeometry(arcCurve, 48, 0.028, 16, false),
                new THREE.MeshBasicMaterial({ color: 0xffffff })
            );
            arcHighlight.position.y = 0.03;
            headVisualGroup.add(arcHighlight);
            [
                { radius: 0.045, position: [0.26, -0.18, 0.44 + visorSphereRadius * 0.88] },
                { radius: 0.028, position: [0.36, -0.11, 0.44 + visorSphereRadius * 0.86] }
            ].forEach(dot => {
                const mesh = new THREE.Mesh(
                    new THREE.SphereGeometry(dot.radius, 24, 24),
                    new THREE.MeshBasicMaterial({ color: 0x9b92b0 })
                );
                mesh.position.set(...dot.position);
                mesh.scale.set(1, 1, 0.25);
                headVisualGroup.add(mesh);
            });
            [-1, 1].forEach(side => {
                const hingeGroup = new THREE.Group();
                hingeGroup.position.set(side * 0.9, 0, 0.06);
                hingeGroup.rotation.z = Math.PI / 2;
                headVisualGroup.add(hingeGroup);
                addPart(
                    hingeGroup,
                    new THREE.CylinderGeometry(0.22, 0.25, 0.16, 24),
                    hingeCylinderMat,
                    null,
                    null,
                    null,
                    [1.12, 1.25, 1.12]
                );
                addPart(
                    hingeGroup,
                    new THREE.SphereGeometry(0.185, 20, 20),
                    hingeSphereMat,
                    [0, -side * 0.075, 0],
                    null,
                    [1, 0.68, 1],
                    1.13
                );
            });

            [
                ...Object.values(astronautArmSegments.L),
                ...Object.values(astronautArmSegments.R),
                ...astronautLegSegments.flatMap(segments => Object.values(segments)),
                ...astronautFootGroups
            ].forEach(group => {
                astronautLimbRestRotations.set(group, group.quaternion.clone());
            });
            scene.add(astronautGroup);
        }

        function setBvhStatus(message) {
            bvhUi.status.textContent = message;
        }

        function syncBvhBendControls() {
            bvhUi.bendArm.value = String(bvhBends.arm);
            bvhUi.bendLeg.value = String(bvhBends.leg);
            bvhUi.bendTorso.value = String(bvhBends.torso);
        }

        function loadBvhBends() {
            try {
                const saved = JSON.parse(localStorage.getItem(BEND_SETTINGS_KEY) || 'null');
                if (saved && typeof saved === 'object') {
                    ['arm', 'leg', 'torso'].forEach(group => {
                        if (Number.isFinite(saved[group])) {
                            bvhBends[group] = Math.max(0, Math.min(100, saved[group]));
                        }
                    });
                }
            } catch (error) {
                setBvhStatus(`Nilai lengkungan tersimpan gagal dibaca: ${error.message}`);
            }
            syncBvhBendControls();
        }

        function persistBvhBends() {
            try {
                localStorage.setItem(BEND_SETTINGS_KEY, JSON.stringify(bvhBends));
            } catch (error) {
                setBvhStatus(`Nilai lengkungan berubah, tetapi tidak dapat disimpan: ${error.message}`);
            }
        }

        function syncAstronautCalibrationControls() {
            bvhUi.actorRotationScale.value = String(Math.round(astronautCalibration.actorRotationScale * 100));
            bvhUi.headRotationScale.value = String(Math.round(astronautCalibration.headRotationScale * 100));
            bvhUi.headPitchOffset.value = String(astronautCalibration.headPitchOffsetDegrees);
            bvhUi.footRotationScale.value = String(Math.round(astronautCalibration.footRotationScale * 100));
            bvhUi.legLowering.value = String(Math.round(astronautCalibration.legLowering * 100));
            bvhUi.headDepthOffset.value = String(Math.round(astronautCalibration.headDepthOffsetMeters * 100));
        }

        async function loadAstronautCalibration() {
            const response = await fetch('/api/astronaut-settings');
            if (!response.ok) throw new Error(`Aturan karakter gagal dimuat: HTTP ${response.status}`);
            const settings = await response.json();
            if (!settings || settings.version !== 1 ||
                !Number.isFinite(settings.actorRotationScale) ||
                !Number.isFinite(settings.headRotationScale) ||
                !Number.isFinite(settings.headPitchOffsetDegrees) ||
                !Number.isFinite(settings.footRotationScale) ||
                !Number.isFinite(settings.legLowering)) {
                throw new Error('Format aturan karakter dari JSON tidak valid.');
            }
            const headDepthOffsetMeters = Number.isFinite(settings.headDepthOffsetMeters)
                ? settings.headDepthOffsetMeters
                : 0;
            astronautCalibration = {
                actorRotationScale: Math.max(0, Math.min(1.5, settings.actorRotationScale)),
                headRotationScale: Math.max(0, Math.min(1.5, settings.headRotationScale)),
                headPitchOffsetDegrees: Math.max(0, Math.min(20, settings.headPitchOffsetDegrees)),
                footRotationScale: Math.max(0, Math.min(1.5, settings.footRotationScale)),
                legLowering: Math.max(0, Math.min(0.15, settings.legLowering)),
                headDepthOffsetMeters: Math.max(-0.30, Math.min(0.30, headDepthOffsetMeters))
            };
            syncAstronautCalibrationControls();
            bvhUi.calibrationStatus.textContent = 'Aturan karakter dimuat dari JSON server.';
        }

        async function persistAstronautCalibration() {
            const response = await fetch('/api/astronaut-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ version: 1, ...astronautCalibration })
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.error || `HTTP ${response.status}`);
            }
            bvhUi.calibrationStatus.textContent = 'Aturan karakter tersimpan ke mappings/characters.json.';
        }

        function bvhPageSettings() {
            try {
                const value = JSON.parse(localStorage.getItem('bone-editor-bvh-three-settings-v1') || 'null');
                return value && typeof value === 'object' ? value : {};
            } catch (error) {
                setBvhStatus(`Pengaturan BVH tersimpan tidak dapat dibaca: ${error.message}`);
                return {};
            }
        }

        function persistBvhSource(name, sourceKind) {
            try {
                const settings = bvhPageSettings();
                localStorage.setItem('bone-editor-bvh-three-settings-v1', JSON.stringify({
                    ...settings,
                    version: 1,
                    sourceName: name,
                    sourceKind
                }));
            } catch (error) {
                setBvhStatus(`BVH dipilih, tetapi pilihannya tidak dapat disimpan: ${error.message}`);
            }
        }

        function openBvhUploadDatabase() {
            if (!window.indexedDB) throw new Error('Penyimpanan IndexedDB tidak tersedia.');
            return new Promise((resolve, reject) => {
                const request = window.indexedDB.open('bone-editor-bvh-three-uploads', 1);
                request.onupgradeneeded = () => {
                    if (!request.result.objectStoreNames.contains('files')) {
                        request.result.createObjectStore('files');
                    }
                };
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error || new Error('Database BVH tidak dapat dibuka.'));
            });
        }

        async function storeBvhUpload(name, contents) {
            const database = await openBvhUploadDatabase();
            try {
                await new Promise((resolve, reject) => {
                    const transaction = database.transaction('files', 'readwrite');
                    transaction.objectStore('files').put(contents, name);
                    transaction.oncomplete = resolve;
                    transaction.onerror = () => reject(transaction.error || new Error('BVH gagal disimpan.'));
                    transaction.onabort = () => reject(transaction.error || new Error('Penyimpanan BVH dibatalkan.'));
                });
            } finally {
                database.close();
            }
        }

        async function readBvhUpload(name) {
            const database = await openBvhUploadDatabase();
            try {
                return await new Promise((resolve, reject) => {
                    const transaction = database.transaction('files', 'readonly');
                    const request = transaction.objectStore('files').get(name);
                    request.onsuccess = () => resolve(typeof request.result === 'string' ? request.result : null);
                    request.onerror = () => reject(request.error || new Error('BVH tersimpan gagal dibaca.'));
                    transaction.onabort = () => reject(transaction.error || new Error('Pembacaan BVH dibatalkan.'));
                });
            } finally {
                database.close();
            }
        }

        // These lengths fit the astronaut's mesh proportions, not the editor's saved line lengths.
        const ASTRONAUT_BONES = [
            { id: 'abdomen', parent: null, length: 0.14, rest: [0, 1, 0] },
            { id: 'chest', parent: 'abdomen', length: 0.40, rest: [0, 1, 0] },
            { id: 'neck', parent: 'chest', length: 0.32, rest: [0, 1, 0] },
            { id: 'head', parent: 'neck', length: 0.88, rest: [0, 1, 0], isHead: true },
            { id: 'clavL', parent: 'chest', length: 0.64, rest: [-1, 0, 0] },
            { id: 'uaL', parent: 'clavL', length: 0.35, rest: [-1, 0, 0] },
            { id: 'laL', parent: 'uaL', length: 0.32, rest: [-1, 0, 0] },
            { id: 'haL', parent: 'laL', length: 0.18, rest: [-1, 0, 0] },
            { id: 'clavR', parent: 'chest', length: 0.64, rest: [1, 0, 0] },
            { id: 'uaR', parent: 'clavR', length: 0.35, rest: [1, 0, 0] },
            { id: 'laR', parent: 'uaR', length: 0.32, rest: [1, 0, 0] },
            { id: 'haR', parent: 'laR', length: 0.18, rest: [1, 0, 0] },
            { id: 'hipL', parent: 'abdomen', parentAnchor: 'root', length: 0.39, rest: [-0.7, -0.7, 0] },
            { id: 'thL', parent: 'hipL', length: 0.41, rest: [0, -1, 0] },
            { id: 'shL', parent: 'thL', length: 0.24, rest: [0, -1, 0] },
            { id: 'ftL', parent: 'shL', length: 0.25, rest: [0, 0, 1] },
            { id: 'hipR', parent: 'abdomen', parentAnchor: 'root', length: 0.39, rest: [0.7, -0.7, 0] },
            { id: 'thR', parent: 'hipR', length: 0.41, rest: [0, -1, 0] },
            { id: 'shR', parent: 'thR', length: 0.24, rest: [0, -1, 0] },
            { id: 'ftR', parent: 'shR', length: 0.25, rest: [0, 0, 1] }
        ];
        const ASTRONAUT_BONE_IDS = new Set(ASTRONAUT_BONES.map(bone => bone.id));
        const ASTRONAUT_BONES_BY_ID = new Map(ASTRONAUT_BONES.map(bone => [bone.id, bone]));
        const SUGGESTED_BVH_ASSIGNMENTS = {
            Hips: 'abdomen',
            Chest: 'abdomen', Chest2: 'abdomen', Chest3: 'chest', Chest4: 'chest',
            Neck: 'neck', Head: 'head',
            RightCollar: 'clavL', RightShoulder: 'uaL', RightElbow: 'laL', RightWrist: 'haL',
            LeftCollar: 'clavR', LeftShoulder: 'uaR', LeftElbow: 'laR', LeftWrist: 'haR',
            RightHip: 'hipL', RightKnee: 'thL', RightAnkle: 'shL', RightToe: 'ftL',
            LeftHip: 'hipR', LeftKnee: 'thR', LeftAnkle: 'shR', LeftToe: 'ftR'
        };

        function sourceJointForBone(boneId) {
            const names = bvhJointNamesByBone.get(boneId) || [];
            const preferred = {
                abdomen: /^(hips|pelvis)$/i,
                chest: /(chest|spine)/i,
                neck: /neck/i,
                head: /head/i
            }[boneId];
            return (preferred && names.find(name => preferred.test(name))) || names[0] || null;
        }

        function sourceJointForBodyRotation() {
            const rootName = bvhData && bvhData.root.name;
            const pelvisNode = bvhData && bvhData.orderedNodes.find(node =>
                node.parent && node.parent.name === rootName && /(hips|pelvis)/i.test(node.name)
            );
            if (pelvisNode) return pelvisNode.name;

            const names = bvhJointNamesByBone.get('abdomen') || [];
            return names.find(name => name !== rootName && /(hips|pelvis|spine)/i.test(name)) ||
                names.find(name => name !== rootName) ||
                rootName;
        }

        function sourceActorHeading(pose) {
            const jointName = sourceJointForBodyRotation();
            const currentPose = jointName && pose[jointName];
            const basePose = jointName && bvhBasePose[jointName];
            if (!currentPose || !basePose) {
                return new THREE.Quaternion();
            }

            const currentRotation = new THREE.Quaternion(...currentPose.rot);
            const baseRotation = new THREE.Quaternion(...basePose.rot);
            const baseForward = bvhSourceForward.clone()
                .applyQuaternion(baseRotation);
            const currentForward = bvhSourceForward.clone()
                .applyQuaternion(currentRotation);
            const yaw = Math.atan2(currentForward.x, currentForward.z) -
                Math.atan2(baseForward.x, baseForward.z);
            const normalizedYaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
            return new THREE.Quaternion().setFromAxisAngle(
                new THREE.Vector3(0, 1, 0),
                normalizedYaw
            );
        }

        function buildAstronautBvhSkeleton() {
            ASTRONAUT_BONES.forEach(definition => {
                const bone = new THREE.Bone();
                bone.name = definition.id;
                const parent = definition.parent && bvhBoneObjects.get(definition.parent);
                if (parent) parent.add(bone);
                else astronautGroup.add(bone);
                bvhBoneObjects.set(definition.id, bone);
            });

            bvhSkeleton = new THREE.Skeleton([...bvhBoneObjects.values()]);
            const helperGeometry = new THREE.BufferGeometry();
            helperGeometry.setAttribute(
                'position',
                new THREE.BufferAttribute(new Float32Array(ASTRONAUT_BONES.length * 6), 3)
            );
            bvhSkeletonHelper = new THREE.LineSegments(
                helperGeometry,
                new THREE.LineBasicMaterial({
                    color: 0x24b8e6,
                    transparent: true,
                    opacity: 0.9,
                    depthTest: false
                })
            );
            bvhSkeletonHelper.renderOrder = 10;
            bvhSkeletonHelper.frustumCulled = false;
            bvhSkeletonHelper.visible = bvhUi.showSkeleton.checked;
            astronautGroup.add(bvhSkeletonHelper);
        }

        function getAstronautBvhDirections(pose, appliedActorRotation) {
            const directions = new Map();
            const inverseActorRotation = appliedActorRotation.clone().invert();
            const mappedDirections = window.BVHViewer.getMappedDirections(
                bvhNodesByName,
                pose,
                bvhAssignments
            );
            mappedDirections.forEach((direction, boneId) => {
                if (!ASTRONAUT_BONES_BY_ID.has(boneId)) return;
                directions.set(
                    boneId,
                    new THREE.Vector3(...direction)
                        .applyQuaternion(bvhBaseAlignment)
                        .applyQuaternion(inverseActorRotation)
                        .normalize()
                );
            });
            return directions;
        }

        function lowerAstronautLegChain(states, side, amount) {
            if (amount <= 0) return;
            const ids = [`hip${side}`, `th${side}`, `sh${side}`];
            const dropFractions = [0.2, 0.5, 0.85];
            let previousEnd = null;
            ids.forEach((id, index) => {
                const state = states.get(id);
                if (!state) return;
                if (previousEnd) state.start.copy(previousEnd);
                const loweredEnd = state.end.clone();
                loweredEnd.y -= amount * dropFractions[index];
                const direction = loweredEnd.sub(state.start);
                if (direction.lengthSq() < 1e-8) return;
                state.direction.copy(direction).normalize();
                state.length = direction.length();
                state.end.copy(state.start).addScaledVector(state.direction, state.length);
                previousEnd = state.end.clone();
            });
            const foot = states.get(`ft${side}`);
            if (foot && previousEnd) {
                foot.start.copy(previousEnd);
                const direction = foot.end.clone().sub(foot.start);
                if (direction.lengthSq() > 1e-8) {
                    foot.direction.copy(direction).normalize();
                    foot.length = direction.length();
                }
            }
        }

        function scaleAstronautFootState(state, rotationScale) {
            if (!state || state.direction.lengthSq() < 1e-8) return;
            const forward = new THREE.Vector3(0, 0, 1);
            const sourceRotation = new THREE.Quaternion()
                .setFromUnitVectors(forward, state.direction.clone().normalize());
            state.direction.copy(
                forward.clone()
                    .applyQuaternion(new THREE.Quaternion().slerp(sourceRotation, rotationScale))
                    .normalize()
            );
            state.end.copy(state.start).addScaledVector(state.direction, state.length);
            state.visualDirection = state.direction.clone();
        }

        function applyAstronautLimbRotation(group, restAxis, direction, parentRotation, invert = false) {
            const restRotation = astronautLimbRestRotations.get(group);
            if (!restRotation) return;
            if (!direction) {
                group.quaternion.copy(restRotation);
                return;
            }

            const targetDirection = direction.clone();
            if (invert) targetDirection.negate();
            targetDirection.applyQuaternion(parentRotation.clone().invert()).normalize();
            const initialDirection = restAxis.clone().applyQuaternion(restRotation).normalize();
            const alignment = new THREE.Quaternion().setFromUnitVectors(
                initialDirection,
                targetDirection
            );
            group.quaternion.copy(alignment.multiply(restRotation));
        }

        function applyAstronautArmRotations(states) {
            ['L', 'R'].forEach(side => {
                const segments = astronautArmSegments[side];
                const restAxis = new THREE.Vector3(side === 'L' ? -1 : 1, 0, 0);
                const chain = [
                    [segments.clavicle, `clav${side}`],
                    [segments.upper, `ua${side}`],
                    [segments.lower, `la${side}`]
                ];
                let parentRotation = torsoGroup.quaternion.clone();
                chain.forEach(([group, boneId]) => {
                    const state = states.get(boneId);
                    const direction = bvhJointNamesByBone.has(boneId) && state
                        ? state.direction
                        : null;
                    applyAstronautLimbRotation(group, restAxis, direction, parentRotation);
                    parentRotation.multiply(group.quaternion);
                });
            });
        }

        function applyAstronautFootRotation(group, footState, boneId, parentRotation) {
            const restRotation = astronautLimbRestRotations.get(group);
            if (!restRotation) return;
            if (!footState || !bvhJointNamesByBone.has(boneId)) {
                group.quaternion.copy(restRotation);
                return;
            }

            const footDirection = (footState.visualDirection || footState.direction)
                .clone()
                .applyQuaternion(parentRotation.clone().invert())
                .normalize();
            const initialDirection = new THREE.Vector3(0, 0, 1)
                .applyQuaternion(restRotation)
                .normalize();
            const alignment = new THREE.Quaternion().setFromUnitVectors(
                initialDirection,
                footDirection
            );
            group.quaternion.copy(alignment.multiply(restRotation));
        }

        function applyAstronautLegRotations(states) {
            astronautLegSegments.forEach((segments, index) => {
                const side = index === 0 ? 'L' : 'R';
                const restAxis = new THREE.Vector3(0, -1, 0);
                const chain = [
                    [segments.hip, `hip${side}`],
                    [segments.thigh, `th${side}`],
                    [segments.shin, `sh${side}`]
                ];
                let parentRotation = new THREE.Quaternion();
                chain.forEach(([group, boneId]) => {
                    const state = states.get(boneId);
                    const direction = bvhJointNamesByBone.has(boneId) && state
                        ? state.direction
                        : null;
                    applyAstronautLimbRotation(group, restAxis, direction, parentRotation);
                    parentRotation.multiply(group.quaternion);
                });
                applyAstronautFootRotation(
                    astronautFootGroups[index],
                    states.get(`ft${side}`),
                    `ft${side}`,
                    parentRotation
                );
            });
        }

        function updateAstronautBvhSkeleton(
            pose,
            appliedActorRotation,
            legLowering,
            footRotationScale
        ) {
            const directions = getAstronautBvhDirections(pose, appliedActorRotation);
            const states = new Map();
            const mappedBoneIds = new Set(Object.values(bvhAssignments));
            ASTRONAUT_BONES.forEach(definition => {
                const parentState = definition.parent ? states.get(definition.parent) : null;
                const start = parentState
                    ? (definition.parentAnchor === 'root' ? parentState.start : parentState.end).clone()
                    : new THREE.Vector3(0, 1.14, 0);
                const direction = (directions.get(definition.id) ||
                    new THREE.Vector3(...definition.rest)).clone().normalize();
                const end = start.clone().addScaledVector(direction, definition.length);
                states.set(definition.id, {
                    start, end, direction, length: definition.length
                });
            });
            scaleAstronautFootState(states.get('ftL'), footRotationScale);
            scaleAstronautFootState(states.get('ftR'), footRotationScale);
            lowerAstronautLegChain(states, 'L', legLowering);
            lowerAstronautLegChain(states, 'R', legLowering);
            ASTRONAUT_BONES.forEach(definition => {
                const state = states.get(definition.id);
                const bone = bvhBoneObjects.get(definition.id);
                const parentDefinition = definition.parent && ASTRONAUT_BONES_BY_ID.get(definition.parent);
                if (parentDefinition) {
                    bone.position.copy(state.start).sub(states.get(parentDefinition.id).start);
                } else {
                    bone.position.copy(state.start);
                }
                bone.quaternion.identity();
            });

            const mappedBones = ASTRONAUT_BONES.filter(definition =>
                mappedBoneIds.has(definition.id) && !definition.isHead
            );
            const positions = bvhSkeletonHelper.geometry.attributes.position;
            mappedBones.forEach((definition, index) => {
                const state = states.get(definition.id);
                positions.setXYZ(index * 2, state.start.x, state.start.y, state.start.z);
                positions.setXYZ(index * 2 + 1, state.end.x, state.end.y, state.end.z);
            });
            positions.needsUpdate = true;
            bvhSkeletonHelper.geometry.setDrawRange(0, mappedBones.length * 2);
            astronautGroup.updateMatrixWorld(true);
            bvhSkeleton.update();
            bvhSkeletonHelper.visible = bvhUi.showSkeleton.checked;
            return states;
        }

        function applyBvhFrame(frameIndex) {
            if (!bvhData) return;
            bvhFrame = Math.max(0, Math.min(bvhData.frames.length - 1, frameIndex));
            const pose = window.BVHViewer.buildPoseForFrame(
                bvhData.root,
                bvhData.frames[bvhFrame]
            );
            const rootPose = pose[bvhData.root.name];
            const rootPosition = new THREE.Vector3(...rootPose.pos);
            const sourceActorRotation = sourceActorHeading(pose);
            const actorRotation = new THREE.Quaternion()
                .slerp(sourceActorRotation, astronautCalibration.actorRotationScale);
            const rootPivot = new THREE.Vector3(0, 1.14, 0);
            astronautGroup.quaternion.copy(actorRotation);
            astronautGroup.position.copy(rootPosition)
                .sub(bvhInitialRoot)
                .applyQuaternion(bvhBaseAlignment)
                .multiplyScalar(bvhScale)
                .add(rootPivot)
                .sub(rootPivot.clone().applyQuaternion(actorRotation));

            const states = updateAstronautBvhSkeleton(
                pose,
                actorRotation,
                astronautCalibration.legLowering,
                astronautCalibration.footRotationScale
            );
            const abdomenState = states.get('abdomen');
            const chestState = states.get('chest');
            if (abdomenState && chestState) {
                torsoGroup.position.copy(abdomenState.end);
                torsoGroup.quaternion.setFromUnitVectors(
                    new THREE.Vector3(0, 1, 0),
                    chestState.direction
                );
            }
            const headName = sourceJointForBone('head');
            const headPose = headName && pose[headName];
            if (headPose) {
                headGroup.position.copy(states.get('head').start);
                headGroup.position.z += astronautCalibration.headDepthOffsetMeters;
                headVisualGroup.position.copy(bvhHeadRestOffset);
                headVisualGroup.position.y -= ASTRONAUT_HEAD_LOWERING;
                const baseHeadRotation = new THREE.Quaternion(...bvhBasePose[headName].rot);
                const sourceHeadRotation = new THREE.Quaternion(...headPose.rot)
                    .multiply(baseHeadRotation.invert());
                const inverseBaseAlignment = bvhBaseAlignment.clone().invert();
                const alignedHeadRotation = bvhBaseAlignment.clone()
                    .multiply(sourceHeadRotation)
                    .multiply(inverseBaseAlignment);
                const localHeadRotation = sourceActorRotation.clone().invert()
                    .multiply(alignedHeadRotation);
                const scaledHeadRotation = new THREE.Quaternion().slerp(
                    localHeadRotation,
                    astronautCalibration.headRotationScale
                );
                const headPitchCorrection = new THREE.Quaternion().setFromAxisAngle(
                    new THREE.Vector3(1, 0, 0),
                    astronautCalibration.headPitchOffsetDegrees * Math.PI / 180
                );
                headGroup.quaternion.copy(scaledHeadRotation.multiply(headPitchCorrection));
            }

            applyAstronautArmRotations(states);
            applyAstronautLegRotations(states);

            bvhUi.frame.value = String(bvhFrame);
            bvhUi.frameLabel.textContent = `${bvhFrame + 1} / ${bvhData.frames.length}`;
        }

        function stopBvhPlayback() {
            if (bvhTimer) clearInterval(bvhTimer);
            bvhTimer = null;
            bvhUi.play.textContent = '▶ Putar BVH';
        }

        function startBvhPlayback() {
            stopBvhPlayback();
            if (!bvhData || !bvhData.frames.length) return;
            bvhUi.play.textContent = '❚❚ Jeda BVH';
            bvhTimer = setInterval(() => {
                applyBvhFrame((bvhFrame + 1) % bvhData.frames.length);
            }, Math.max(10, bvhData.frameTime * 1000));
        }

        async function loadBvhText(text, sourceName, sourceKind = 'library') {
            const data = window.BVHViewer.parseBvhContent(text);
            const mappingResponse = await fetch('/api/mappings');
            if (!mappingResponse.ok) throw new Error(`Mapping BVH gagal dimuat: HTTP ${mappingResponse.status}`);
            const store = await mappingResponse.json();
            const nodeNames = new Set(data.orderedNodes.map(node => node.name));
            const filterAssignments = assignments => Object.fromEntries(
                Object.entries(assignments || {}).filter(([name, boneId]) =>
                    nodeNames.has(name) && ASTRONAUT_BONE_IDS.has(boneId)
                )
            );
            const lastNamedProfile = Array.isArray(store.profiles)
                ? store.profiles.find(profile =>
                    profile &&
                    typeof profile.name === 'string' &&
                    profile.name.trim().toLocaleLowerCase() === 'terakhir'
                )
                : null;
            const lastNamedAssignments = lastNamedProfile && lastNamedProfile.assignments;
            const hasLastNamedAssignments = lastNamedAssignments &&
                Object.keys(lastNamedAssignments).length > 0;
            const currentAssignments = store.currentSourceName === sourceName
                ? store.currentAssignments
                : null;
            const latestAssignments = store.latestRig && store.latestRig.assignments;
            const rawAssignments = hasLastNamedAssignments
                ? lastNamedAssignments
                : currentAssignments && Object.keys(currentAssignments).length
                    ? currentAssignments
                    : latestAssignments && Object.keys(latestAssignments).length
                        ? latestAssignments
                        : SUGGESTED_BVH_ASSIGNMENTS;
            const mappingProfileLabel = hasLastNamedAssignments
                ? 'preset rig "terakhir"'
                : currentAssignments && Object.keys(currentAssignments).length
                    ? 'mapping aktif'
                    : latestAssignments && Object.keys(latestAssignments).length
                        ? 'rig terakhir'
                        : 'saran bawaan';
            bvhAssignments = filterAssignments(rawAssignments);
            bvhNodesByName = new Map(data.orderedNodes.map(node => [node.name, node]));
            bvhJointNamesByBone = new Map();
            Object.entries(bvhAssignments).forEach(([jointName, boneId]) => {
                if (!bvhJointNamesByBone.has(boneId)) bvhJointNamesByBone.set(boneId, []);
                bvhJointNamesByBone.get(boneId).push(jointName);
            });

            bvhData = data;
            bvhFrame = 0;
            bvhBasePose = window.BVHViewer.buildPoseForFrame(data.root, data.frames[0]);
            bvhInitialRoot = new THREE.Vector3(...bvhBasePose[data.root.name].pos);
            const headName = sourceJointForBone('head');
            const headPose = headName && bvhBasePose[headName];
            const bodyJointName = sourceJointForBodyRotation();
            const bodyRotation = bodyJointName && bvhBasePose[bodyJointName];
            const baseForward = bodyRotation
                ? bvhSourceForward.clone()
                    .applyQuaternion(new THREE.Quaternion(...bodyRotation.rot))
                : bvhSourceForward.clone();
            const baseYaw = Math.atan2(baseForward.x, baseForward.z);
            bvhBaseAlignment = new THREE.Quaternion().setFromAxisAngle(
                new THREE.Vector3(0, 1, 0),
                -baseYaw
            );
            const baseDirections = window.BVHViewer.getMappedDirections(
                bvhNodesByName,
                bvhBasePose,
                bvhAssignments
            );
            const baseHeadDirection = baseDirections.get('head');
            bvhHeadRestOffset = baseHeadDirection
                ? new THREE.Vector3(...baseHeadDirection)
                    .applyQuaternion(bvhBaseAlignment)
                    .normalize()
                    .multiplyScalar(ASTRONAUT_HEAD_VISUAL_OFFSET)
                : new THREE.Vector3(0, ASTRONAUT_HEAD_VISUAL_OFFSET, 0);
            const height = headPose
                ? new THREE.Vector3(...headPose.pos).distanceTo(bvhInitialRoot)
                : 80;
            bvhScale = 1.52 / Math.max(height, 1);
            bvhUi.frame.max = String(data.frames.length - 1);
            bvhUi.frame.disabled = false;
            bvhUi.play.disabled = false;
            bvhUi.showSkeleton.disabled = false;
            bvhData.sourceName = sourceName;
            bvhData.sourceKind = sourceKind;
            isIdleActive = false;
            document.getElementById('btn-toggle-idle').disabled = true;
            document.getElementById('idle-text').textContent = 'BVH: Aktif';
            document.getElementById('idle-indicator').classList.remove('bg-emerald-500');
            document.getElementById('idle-indicator').classList.add('bg-slate-400');
            applyBvhFrame(0);
            persistBvhSource(sourceName, sourceKind);
            setBvhStatus(
                `${sourceName} · ${mappingProfileLabel} · ${Object.keys(bvhAssignments).length} joint mapping · diputar otomatis`
            );
            startBvhPlayback();
        }

        async function loadBvhLibraryFile(name) {
            setBvhStatus(`Memuat ${name}…`);
            const response = await fetch(`/api/bvh/${encodeURIComponent(name)}`);
            if (!response.ok) throw new Error(`HTTP ${response.status} saat memuat ${name}`);
            await loadBvhText(await response.text(), name, 'library');
        }

        async function loadBvhLibrary() {
            const response = await fetch('/api/bvh');
            if (!response.ok) throw new Error(`HTTP ${response.status} saat memuat daftar BVH`);
            const result = await response.json();
            if (!Array.isArray(result.files)) throw new Error('Daftar BVH dari server tidak valid.');
            bvhUi.library.replaceChildren();
            result.files.forEach(name => {
                const option = document.createElement('option');
                option.value = name;
                option.textContent = name;
                bvhUi.library.appendChild(option);
            });

            const saved = bvhPageSettings();
            let defaultName = saved.sourceKind === 'library' && result.files.includes(saved.sourceName)
                ? saved.sourceName
                : (result.files.includes('sample-walk.bvh') ? 'sample-walk.bvh' : result.files[0]);
            if (saved.sourceKind === 'upload' && saved.sourceName) {
                try {
                    const stored = await readBvhUpload(saved.sourceName);
                    if (stored) {
                        const option = document.createElement('option');
                        option.value = saved.sourceName;
                        option.textContent = `${saved.sourceName} (unggahan lokal)`;
                        bvhUi.library.appendChild(option);
                        bvhUi.library.value = saved.sourceName;
                        await loadBvhText(stored, saved.sourceName, 'upload');
                        return;
                    }
                } catch (error) {
                    setBvhStatus(`BVH unggahan gagal dipulihkan: ${error.message}`);
                }
            }
            if (!defaultName) {
                bvhUi.library.disabled = true;
                setBvhStatus('Tidak ada file BVH di folder bvh.');
                return;
            }
            bvhUi.library.value = defaultName;
            await loadBvhLibraryFile(defaultName);
        }

        /**
         * Inisialisasi Scene, Camera, Renderer, Lighting & Controls
         */
        async function init() {
            const container = document.getElementById('canvas-container');

            // 1. Scene
            scene = new THREE.Scene();
            scene.background = new THREE.Color(0x9395e8);

            // 2. Camera
            camera = new THREE.PerspectiveCamera(
                45,
                window.innerWidth / window.innerHeight,
                0.1,
                100
            );
            camera.position.copy(INITIAL_CAM_POS);

            // 3. Renderer
            renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
            renderer.setSize(window.innerWidth, window.innerHeight);
            renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
            renderer.outputEncoding = THREE.sRGBEncoding;
            container.appendChild(renderer.domElement);

            // 4. Pencahayaan Satu Titik Tetap di dalam Ruangan
            // Menggunakan satu titik cahaya utama (PointLight) agar arah datang cahaya tetap
            // dan memunculkan pita bayangan bertingkat (cel-shaded) pada MeshToonMaterial
            const ambientLight = new THREE.AmbientLight(0xffffff, 0.16);
            scene.add(ambientLight);

            roomPointLight = new THREE.PointLight(0xfff9eb, 1.55, 26, 1.1);
            roomPointLight.position.copy(ROOM_LIGHT_POS);
            scene.add(roomPointLight);

            // 5. Bangun Ruangan & Karakter Astronot Gemoy
            buildRoom();
            await buildChibiAstronaut();
            buildAstronautBvhSkeleton();

            // 6. OrbitControls (Putar 360° Kiri, Kanan, Atas, Bawah & Zoom)
            controls = new THREE.OrbitControls(camera, renderer.domElement);
            controls.target.copy(INITIAL_CAM_TARGET);
            controls.enableDamping = true;
            controls.dampingFactor = 0.07;
            controls.rotateSpeed = 0.85;
            controls.zoomSpeed = 1.0;
            controls.panSpeed = 0.7;

            controls.minDistance = 2.6;
            controls.maxDistance = 14.0;
            controls.minPolarAngle = 0.05;
            controls.maxPolarAngle = Math.PI - 0.05;
            controls.update();

            // 7. Event Listeners UI & Window Resize
            setupEvents();
            loadBvhBends();
            loadAstronautCalibration()
                .then(() => loadBvhLibrary())
                .catch(error => {
                    bvhUi.calibrationStatus.textContent = `Aturan karakter gagal dimuat: ${error.message}`;
                    setBvhStatus(`Gagal memuat pengaturan astronot/BVH: ${error.message}`);
                });
        }

        /**
         * Mengatur tombol interaktif dan perubahan ukuran layar
         */
        function setupEvents() {
            window.addEventListener('resize', () => {
                camera.aspect = window.innerWidth / window.innerHeight;
                camera.updateProjectionMatrix();
                renderer.setSize(window.innerWidth, window.innerHeight);
            });

            // Tombol Reset Kamera
            document.getElementById('btn-reset-cam').addEventListener('click', () => {
                camera.position.copy(INITIAL_CAM_POS);
                controls.target.copy(INITIAL_CAM_TARGET);
                controls.update();
            });

            // Tombol Toggle Animasi Napas
            const btnIdle = document.getElementById('btn-toggle-idle');
            const idleText = document.getElementById('idle-text');
            const idleIndicator = document.getElementById('idle-indicator');

            btnIdle.addEventListener('click', () => {
                if (bvhData) return;
                isIdleActive = !isIdleActive;
                if (isIdleActive) {
                    idleText.textContent = 'Napas: Aktif';
                    idleIndicator.classList.remove('bg-slate-400');
                    idleIndicator.classList.add('bg-emerald-500');
                } else {
                    idleText.textContent = 'Napas: Jeda';
                    idleIndicator.classList.remove('bg-emerald-500');
                    idleIndicator.classList.add('bg-slate-400');
                }
            });

            bvhUi.library.addEventListener('change', async () => {
                if (!bvhUi.library.value) return;
                try {
                    await loadBvhLibraryFile(bvhUi.library.value);
                } catch (error) {
                    setBvhStatus(`Gagal memuat ${bvhUi.library.value}: ${error.message}`);
                }
            });
            bvhUi.file.addEventListener('change', async () => {
                const file = bvhUi.file.files && bvhUi.file.files[0];
                if (!file) return;
                try {
                    const contents = await file.text();
                    await loadBvhText(contents, file.name, 'upload');
                    let option = [...bvhUi.library.options].find(item => item.value === file.name);
                    if (!option) {
                        option = document.createElement('option');
                        option.value = file.name;
                        option.textContent = `${file.name} (unggahan lokal)`;
                        bvhUi.library.appendChild(option);
                    }
                    bvhUi.library.value = file.name;
                    await storeBvhUpload(file.name, contents);
                } catch (error) {
                    setBvhStatus(`BVH gagal dimuat atau disimpan: ${error.message}`);
                } finally {
                    bvhUi.file.value = '';
                }
            });
            bvhUi.play.addEventListener('click', () => {
                if (bvhTimer) stopBvhPlayback();
                else startBvhPlayback();
            });
            bvhUi.frame.addEventListener('input', () => applyBvhFrame(Number(bvhUi.frame.value)));
            bvhUi.showSkeleton.addEventListener('change', () => {
                if (!bvhSkeletonHelper) return;
                bvhSkeletonHelper.visible = bvhUi.showSkeleton.checked;
            });
            [
                ['arm', bvhUi.bendArm],
                ['leg', bvhUi.bendLeg],
                ['torso', bvhUi.bendTorso]
            ].forEach(([group, input]) => {
                input.addEventListener('input', () => {
                    bvhBends[group] = Number(input.value);
                    persistBvhBends();
                    if (bvhData) applyBvhFrame(bvhFrame);
                });
            });

            [
                ['actorRotationScale', bvhUi.actorRotationScale, value => value / 100],
                ['headRotationScale', bvhUi.headRotationScale, value => value / 100],
                ['headPitchOffsetDegrees', bvhUi.headPitchOffset, value => value],
                ['footRotationScale', bvhUi.footRotationScale, value => value / 100],
                ['legLowering', bvhUi.legLowering, value => value / 100],
                ['headDepthOffsetMeters', bvhUi.headDepthOffset, value => value / 100]
            ].forEach(([key, input, convert]) => {
                input.addEventListener('input', () => {
                    astronautCalibration[key] = convert(Number(input.value));
                    if (bvhData) applyBvhFrame(bvhFrame);
                    bvhUi.calibrationStatus.textContent = 'Perubahan belum disimpan ke JSON.';
                });
            });
            bvhUi.saveCalibration.addEventListener('click', () => {
                bvhUi.saveCalibration.disabled = true;
                persistAstronautCalibration()
                    .catch(error => {
                        bvhUi.calibrationStatus.textContent =
                            `Aturan karakter gagal disimpan ke JSON: ${error.message}`;
                    })
                    .finally(() => {
                        bvhUi.saveCalibration.disabled = false;
                    });
            });
        }

        /**
         * Loop Animasi Utama
         */
        function animate() {
            requestAnimationFrame(animate);

            const elapsed = clock.getElapsedTime();

            if (isIdleActive && astronautGroup) {
                const breath = Math.sin(elapsed * 2.4);

                torsoGroup.position.y = 1.28 + breath * 0.025;
                headGroup.position.y = 2.66 - ASTRONAUT_HEAD_VISUAL_OFFSET -
                    ASTRONAUT_HEAD_LOWERING + breath * 0.035;
                headGroup.rotation.z = Math.sin(elapsed * 1.2) * 0.03;
                headGroup.rotation.y = Math.cos(elapsed * 0.9) * 0.04;

                astronautArmSegments.L.upper.rotation.z = 0.22 + breath * 0.045;
                astronautArmSegments.R.upper.rotation.z = -0.22 - breath * 0.045;
            }
            controls.update();
            updateRoomOcclusion();

            renderer.render(scene, camera);
        }

        window.onload = async function () {
            try {
                await init();
                animate();
            } catch (error) {
                console.error('Gagal menginisialisasi editor astronot.', error);
                setBvhStatus(`Model astronot gagal dimuat: ${error.message}`);
            }
        };
    
