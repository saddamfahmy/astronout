        /**
         * ============================================================================
         * APLIKASI 3D ASTRONOT ANAK GEMOY (OUTLINED CEL-SHADED VECTOR EXPLAINER)
         * ============================================================================
         */

        let scene, camera, renderer, controls;
        let astronautGroup, headGroup, headVisualGroup, leftArmGroup, rightArmGroup, torsoGroup;
        let astronautAnimationGroups = [];
        let astronautAnimationRestPose = new Map();
        let astronautAnimationBoneLengths = { height: 1 };
        let characterTimeline = null;
        let rigSelectionMarker = null;
        let selectedAnimationGroup = null;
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
            modeGlobal: document.getElementById('bvh-mode-global'),
            modeAnimation: document.getElementById('bvh-mode-animation'),
            modeDescription: document.getElementById('bvh-mode-description'),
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
        const DEFAULT_BVH_ANIMATION_SCALES = Object.freeze({
            armBend: 1,
            legBend: 1,
            torsoBend: 1,
            actorRotationScale: 1,
            headRotationScale: 1,
            headPitchOffset: 1,
            footRotationScale: 1,
            legLowering: 1,
            headDepthOffset: 1
        });
        const BVH_ANIMATION_SCALE_KEYS = Object.keys(DEFAULT_BVH_ANIMATION_SCALES);
        let bvhSettingsMode = 'global';
        let activeBvhAnimationScales = { ...DEFAULT_BVH_ANIMATION_SCALES };
        let activeBvhAnimationSource = '';
        let bvhScalesForCurrentBake = null;
        let bvhAnimationRebakeTimer = null;
        let bvhAnimationRebakeInProgress = false;
        let bvhAnimationRebakeQueued = false;
        let ASTRONAUT_HEAD_LOWERING = 0.08;
        let ASTRONAUT_HEAD_VISUAL_OFFSET = 0.88;
        let ASTRONAUT_TORSO_BASE_Y = 1.28;
        let ASTRONAUT_HEAD_BASE_Y = 1.7;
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

        async function buildChibiAstronaut() {
            const response = await fetch('/objects/chibi-astronaut.json');
            if (!response.ok) {
                throw new Error(`Definisi karakter gagal dimuat: HTTP ${response.status}`);
            }
            const definition = await response.json();
            const rig = definition && definition.rig;
            const mapping = definition && definition.mapping;
            const referencePose = rig && rig.referencePose;
            if (!definition || typeof definition !== 'object' || Array.isArray(definition) ||
                definition.version !== 1 ||
                definition.id !== 'ChibiAstronaut' ||
                definition.builder !== 'chibi-astronaut' ||
                !definition.model || definition.model.type !== 'group' ||
                !Array.isArray(rig && rig.bones) || rig.bones.length === 0 ||
                !mapping || !mapping.bvhBoneToRigBone ||
                !mapping.rigBoneToVisualGroup ||
                !referencePose ||
                !Number.isFinite(referencePose.torsoY) ||
                !Number.isFinite(referencePose.headBaseY) ||
                !Number.isFinite(referencePose.headVisualOffset) ||
                !Number.isFinite(referencePose.headLowering)) {
                throw new Error('Definisi mesh, rig, atau mapping karakter tidak valid.');
            }

            const boneIds = new Set();
            const bones = rig.bones.map(bone => {
                if (!bone || typeof bone.id !== 'string' || boneIds.has(bone.id) ||
                    !Number.isFinite(bone.length) || !Array.isArray(bone.rest) ||
                    bone.rest.length !== 3 || !bone.rest.every(Number.isFinite)) {
                    throw new Error('Data tulang karakter tidak valid.');
                }
                boneIds.add(bone.id);
                return { ...bone, rest: [...bone.rest] };
            });
            const bonesById = new Map(bones.map(bone => [bone.id, bone]));
            const nextAnimationBoneLengths = Object.fromEntries(
                bones.map(bone => [bone.id, bone.length])
            );
            nextAnimationBoneLengths.height = ['abdomen', 'chest', 'neck', 'head']
                .reduce((total, boneId) => {
                    const bone = bonesById.get(boneId);
                    return total + (bone ? bone.length : 0);
                }, 0);
            if (!Number.isFinite(nextAnimationBoneLengths.height) ||
                nextAnimationBoneLengths.height <= 0) {
                throw new Error('Panjang tulang untuk retarget animasi tidak valid.');
            }
            for (const bone of bones) {
                if (bone.parent !== null && !boneIds.has(bone.parent)) {
                    throw new Error(`Induk tulang karakter tidak ditemukan: ${bone.parent}`);
                }
                if (typeof mapping.rigBoneToVisualGroup[bone.id] !== 'string') {
                    throw new Error(`Mapping visual tulang tidak ditemukan: ${bone.id}`);
                }
            }
            for (const rigBoneId of Object.values(mapping.bvhBoneToRigBone)) {
                if (!boneIds.has(rigBoneId)) {
                    throw new Error(`Mapping BVH menunjuk tulang yang tidak ada: ${rigBoneId}`);
                }
            }

            const model = window.CharacterJsonModel.build(
                THREE,
                celShadedStyle,
                definition.model,
                definition.config || {},
                definition.materials || {}
            );
            const getReference = id => {
                const object = model.references.get(id);
                if (!object) throw new Error(`Node model karakter tidak ditemukan: ${id}`);
                return object;
            };
            const getMappedGroup = boneId => {
                const groupId = mapping.rigBoneToVisualGroup[boneId];
                if (typeof groupId !== 'string') {
                    throw new Error(`Mapping visual tulang tidak ditemukan: ${boneId}`);
                }
                return getReference(groupId);
            };
            for (const groupId of new Set(Object.values(mapping.rigBoneToVisualGroup))) {
                getReference(groupId);
            }

            const arms = {
                L: {
                    clavicle: getMappedGroup('clavL'),
                    upper: getMappedGroup('uaL'),
                    lower: getMappedGroup('laL'),
                    hand: getMappedGroup('haL')
                },
                R: {
                    clavicle: getMappedGroup('clavR'),
                    upper: getMappedGroup('uaR'),
                    lower: getMappedGroup('laR'),
                    hand: getMappedGroup('haR')
                }
            };
            const legs = [
                {
                    hip: getMappedGroup('hipL'),
                    thigh: getMappedGroup('thL'),
                    shin: getMappedGroup('shL')
                },
                {
                    hip: getMappedGroup('hipR'),
                    thigh: getMappedGroup('thR'),
                    shin: getMappedGroup('shR')
                }
            ];
            const feet = [getMappedGroup('ftL'), getMappedGroup('ftR')];
            const nextTorsoGroup = getMappedGroup('abdomen');
            const nextHeadGroup = getMappedGroup('head');
            const nextHeadVisualGroup = getReference('headVisualGroup');
            const boneNamesByGroup = new Map();
            const animationGroupLabels = {
                torsoGroup: 'Badan / dada',
                headGroup: 'Kepala / leher',
                leftArmGroup: 'Selangka kiri',
                leftUpperArmGroup: 'Lengan atas kiri',
                leftLowerArmGroup: 'Lengan bawah kiri',
                leftHandGroup: 'Tangan kiri',
                rightArmGroup: 'Selangka kanan',
                rightUpperArmGroup: 'Lengan atas kanan',
                rightLowerArmGroup: 'Lengan bawah kanan',
                rightHandGroup: 'Tangan kanan',
                leftLegGroup: 'Pinggul kiri',
                leftThighGroup: 'Paha kiri',
                leftShinGroup: 'Tulang kering kiri',
                leftFootGroup: 'Telapak kaki kiri',
                rightLegGroup: 'Pinggul kanan',
                rightThighGroup: 'Paha kanan',
                rightShinGroup: 'Tulang kering kanan',
                rightFootGroup: 'Telapak kaki kanan'
            };
            Object.entries(mapping.rigBoneToVisualGroup).forEach(([boneId, groupId]) => {
                if (!boneNamesByGroup.has(groupId)) boneNamesByGroup.set(groupId, []);
                boneNamesByGroup.get(groupId).push(boneId);
            });
            const nextAnimationGroups = [{
                id: 'root',
                legacyId: 'root',
                lengthAxis: 'all',
                positionLengthKey: 'height',
                label: 'Root / seluruh karakter',
                object: model.object
            }];
            boneNamesByGroup.forEach((boneIdsForGroup, groupId) => {
                const firstBone = bonesById.get(boneIdsForGroup[0]);
                const positionLengthKey = groupId === 'torsoGroup' ||
                    groupId === 'headGroup' ||
                    !firstBone.parent ||
                    firstBone.parentAnchor === 'root'
                    ? 'height'
                    : firstBone.parent;
                const lengthAxis = groupId.endsWith('FootGroup')
                    ? 'z'
                    : /ArmGroup|HandGroup/.test(groupId)
                        ? 'x'
                        : 'y';
                nextAnimationGroups.push({
                    id: boneIdsForGroup.slice().sort().join('_'),
                    legacyId: groupId,
                    lengthAxis,
                    positionLengthKey,
                    label: animationGroupLabels[groupId] || groupId,
                    object: getReference(groupId)
                });
            });

            ASTRONAUT_BONES = bones;
            ASTRONAUT_BONE_IDS = boneIds;
            ASTRONAUT_BONES_BY_ID = new Map(bones.map(bone => [bone.id, bone]));
            astronautAnimationBoneLengths = nextAnimationBoneLengths;
            SUGGESTED_BVH_ASSIGNMENTS = { ...mapping.bvhBoneToRigBone };
            ASTRONAUT_TORSO_BASE_Y = referencePose.torsoY;
            ASTRONAUT_HEAD_VISUAL_OFFSET = referencePose.headVisualOffset;
            ASTRONAUT_HEAD_LOWERING = referencePose.headLowering;
            ASTRONAUT_HEAD_BASE_Y = referencePose.headBaseY;
            bvhHeadRestOffset.set(0, ASTRONAUT_HEAD_VISUAL_OFFSET, 0);
            astronautAnimationGroups = nextAnimationGroups;

            astronautGroup = model.object;
            torsoGroup = nextTorsoGroup;
            headGroup = nextHeadGroup;
            headVisualGroup = nextHeadVisualGroup;
            leftArmGroup = arms.L.clavicle;
            rightArmGroup = arms.R.clavicle;
            astronautArmSegments.L = arms.L;
            astronautArmSegments.R = arms.R;
            astronautLegGroups.length = 0;
            astronautLegSegments.length = 0;
            astronautFootGroups.length = 0;
            astronautLegGroups.push(...legs.map(segments => segments.hip));
            astronautLegSegments.push(...legs);
            astronautFootGroups.push(...feet);
            astronautLimbRestRotations.clear();
            [
                ...Object.values(arms.L),
                ...Object.values(arms.R),
                ...legs.flatMap(segments => Object.values(segments)),
                ...feet
            ].forEach(group => {
                astronautLimbRestRotations.set(group, group.quaternion.clone());
            });
            astronautAnimationRestPose = new Map(astronautAnimationGroups.map(({ id, object }) => [
                id,
                { position: object.position.clone(), quaternion: object.quaternion.clone() }
            ]));
            scene.add(astronautGroup);
        }

        function setBvhStatus(message) {
            bvhUi.status.textContent = message;
        }

        function activeAnimationMatchesBvh() {
            const activeAnimation = characterTimeline && characterTimeline.getActiveAnimation();
            return Boolean(activeAnimation && activeAnimation.source &&
                bvhData && activeAnimation.source === bvhData.sourceName);
        }

        function normalizeBvhAnimationScales(scales) {
            const normalized = { ...DEFAULT_BVH_ANIMATION_SCALES };
            if (!scales || typeof scales !== 'object' || Array.isArray(scales)) return normalized;
            BVH_ANIMATION_SCALE_KEYS.forEach(key => {
                if (Number.isFinite(scales[key])) {
                    normalized[key] = Math.max(0, Math.min(2, scales[key]));
                }
            });
            return normalized;
        }

        function syncActiveBvhAnimation(animation) {
            activeBvhAnimationSource = animation && animation.source || '';
            activeBvhAnimationScales = normalizeBvhAnimationScales(
                animation && animation.calibrationScales
            );
            updateBvhSettingsModeUi();
        }

        function setBvhControlLabel(input, text) {
            const label = input.closest('label');
            if (label && label.firstChild && label.firstChild.nodeType === Node.TEXT_NODE) {
                label.firstChild.textContent = `${text} `;
            }
        }

        function syncBvhSettingsControls() {
            const isAnimationMode = bvhSettingsMode === 'animation';
            const range = (input, globalMin, globalMax, globalValue, scaleKey, label, globalLabel) => {
                input.min = String(isAnimationMode ? 0 : globalMin);
                input.max = String(isAnimationMode ? 200 : globalMax);
                input.step = '1';
                input.value = String(isAnimationMode
                    ? Math.round(activeBvhAnimationScales[scaleKey] * 100)
                    : globalValue);
                setBvhControlLabel(input, isAnimationMode ? `${label} × (%)` : globalLabel);
            };
            range(bvhUi.bendArm, 0, 100, bvhBends.arm, 'armBend', 'Siku', 'Siku');
            range(bvhUi.bendLeg, 0, 100, bvhBends.leg, 'legBend', 'Lutut', 'Lutut');
            range(bvhUi.bendTorso, 0, 100, bvhBends.torso, 'torsoBend', 'Badan', 'Badan');
            range(
                bvhUi.actorRotationScale,
                0,
                150,
                Math.round(astronautCalibration.actorRotationScale * 100),
                'actorRotationScale',
                'Rotasi tubuh',
                'Rotasi tubuh (%)'
            );
            range(
                bvhUi.headRotationScale,
                0,
                150,
                Math.round(astronautCalibration.headRotationScale * 100),
                'headRotationScale',
                'Rotasi kepala',
                'Rotasi kepala (%)'
            );
            range(
                bvhUi.headPitchOffset,
                0,
                20,
                astronautCalibration.headPitchOffsetDegrees,
                'headPitchOffset',
                'Koreksi kepala',
                'Koreksi kepala (°)'
            );
            range(
                bvhUi.footRotationScale,
                0,
                150,
                Math.round(astronautCalibration.footRotationScale * 100),
                'footRotationScale',
                'Rotasi telapak',
                'Rotasi telapak (%)'
            );
            range(
                bvhUi.legLowering,
                0,
                15,
                Math.round(astronautCalibration.legLowering * 100),
                'legLowering',
                'Turunkan kaki',
                'Turunkan kaki (cm)'
            );
            range(
                bvhUi.headDepthOffset,
                -30,
                30,
                Math.round(astronautCalibration.headDepthOffsetMeters * 100),
                'headDepthOffset',
                'Posisi kepala',
                'Majukan/mundurkan kepala (cm)'
            );
        }

        function updateBvhSettingsModeUi() {
            const animationAvailable = activeAnimationMatchesBvh();
            bvhUi.modeAnimation.disabled = !animationAvailable;
            if (!animationAvailable && bvhSettingsMode === 'animation') {
                bvhSettingsMode = 'global';
            }
            const isAnimationMode = bvhSettingsMode === 'animation';
            bvhUi.modeGlobal.setAttribute('aria-pressed', String(!isAnimationMode));
            bvhUi.modeAnimation.setAttribute('aria-pressed', String(isAnimationMode));
            bvhUi.modeGlobal.classList.toggle('bg-[#ffd54f]', !isAnimationMode);
            bvhUi.modeGlobal.classList.toggle('bg-white', isAnimationMode);
            bvhUi.modeAnimation.classList.toggle('bg-[#ffd54f]', isAnimationMode);
            bvhUi.modeAnimation.classList.toggle('bg-white', !isAnimationMode);
            bvhUi.saveCalibration.hidden = isAnimationMode;
            bvhUi.modeDescription.textContent = isAnimationMode
                ? 'Skala dikalikan dengan nilai karakter global. Simpan perubahan melalui Simpan JSON pada timeline.'
                : animationAvailable
                    ? 'Mengubah karakter untuk semua animasi BVH.'
                    : 'Global berlaku untuk karakter; muat BVH sumber klip aktif untuk mengatur skalanya.';
            syncBvhSettingsControls();
        }

        function syncBvhBendControls() {
            syncBvhSettingsControls();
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
            syncBvhSettingsControls();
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
            if (characterTimeline) {
                characterTimeline.setGlobalCorrections(settings.rigCorrections || {});
            }
            syncAstronautCalibrationControls();
            bvhUi.calibrationStatus.textContent = 'Aturan karakter dimuat dari JSON server.';
        }

        async function persistAstronautCalibration(rigCorrections) {
            const response = await fetch('/api/astronaut-settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    version: 1,
                    ...astronautCalibration,
                    rigCorrections: rigCorrections ||
                        (characterTimeline ? characterTimeline.getGlobalCorrections() : {})
                })
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.error || `HTTP ${response.status}`);
            }
            bvhUi.calibrationStatus.textContent = 'Aturan karakter tersimpan ke mappings/characters.json.';
            return true;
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

        let ASTRONAUT_BONES = [];
        let ASTRONAUT_BONE_IDS = new Set();
        let ASTRONAUT_BONES_BY_ID = new Map();
        let SUGGESTED_BVH_ASSIGNMENTS = {};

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

        function getCurrentBvhAnimationScales() {
            return bvhScalesForCurrentBake ||
                (activeBvhAnimationSource && bvhData &&
                    activeBvhAnimationSource === bvhData.sourceName
                    ? activeBvhAnimationScales
                    : DEFAULT_BVH_ANIMATION_SCALES);
        }

        function getEffectiveAstronautCalibration() {
            const scales = getCurrentBvhAnimationScales();
            return {
                actorRotationScale: THREE.MathUtils.clamp(
                    astronautCalibration.actorRotationScale * scales.actorRotationScale,
                    0,
                    1.5
                ),
                headRotationScale: THREE.MathUtils.clamp(
                    astronautCalibration.headRotationScale * scales.headRotationScale,
                    0,
                    1.5
                ),
                headPitchOffsetDegrees: astronautCalibration.headPitchOffsetDegrees *
                    scales.headPitchOffset,
                footRotationScale: THREE.MathUtils.clamp(
                    astronautCalibration.footRotationScale * scales.footRotationScale,
                    0,
                    1.5
                ),
                legLowering: Math.max(
                    0,
                    astronautCalibration.legLowering * scales.legLowering
                ),
                headDepthOffsetMeters: astronautCalibration.headDepthOffsetMeters *
                    scales.headDepthOffset
            };
        }

        function applyAstronautBendCorrections() {
            const scales = getCurrentBvhAnimationScales();
            const armBend = THREE.MathUtils.clamp(
                bvhBends.arm * scales.armBend,
                0,
                200
            );
            const legBend = THREE.MathUtils.clamp(
                bvhBends.leg * scales.legBend,
                0,
                200
            );
            const torsoBend = THREE.MathUtils.clamp(
                bvhBends.torso * scales.torsoBend,
                0,
                200
            );
            const axisZ = new THREE.Vector3(0, 0, 1);
            const axisX = new THREE.Vector3(1, 0, 0);
            astronautArmSegments.L.lower.quaternion.multiply(
                new THREE.Quaternion().setFromAxisAngle(
                    axisZ,
                    THREE.MathUtils.degToRad(armBend * 0.45)
                )
            );
            astronautArmSegments.R.lower.quaternion.multiply(
                new THREE.Quaternion().setFromAxisAngle(
                    axisZ,
                    THREE.MathUtils.degToRad(-armBend * 0.45)
                )
            );
            astronautLegSegments.forEach(segments => {
                segments.shin.quaternion.multiply(
                    new THREE.Quaternion().setFromAxisAngle(
                        axisX,
                        THREE.MathUtils.degToRad(legBend * 0.45)
                    )
                );
            });
            torsoGroup.quaternion.multiply(
                new THREE.Quaternion().setFromAxisAngle(
                    axisX,
                    THREE.MathUtils.degToRad(torsoBend * 0.2)
                )
            );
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

        function applyBvhFrame(frameIndex, applyRigCorrections = true) {
            if (!bvhData) return;
            const calibration = getEffectiveAstronautCalibration();
            bvhFrame = Math.max(0, Math.min(bvhData.frames.length - 1, frameIndex));
            const pose = window.BVHViewer.buildPoseForFrame(
                bvhData.root,
                bvhData.frames[bvhFrame]
            );
            const rootPose = pose[bvhData.root.name];
            const rootPosition = new THREE.Vector3(...rootPose.pos);
            const sourceActorRotation = sourceActorHeading(pose);
            const actorRotation = new THREE.Quaternion()
                .slerp(sourceActorRotation, calibration.actorRotationScale);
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
                calibration.legLowering,
                calibration.footRotationScale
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
                headGroup.position.z += calibration.headDepthOffsetMeters;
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
                    calibration.headRotationScale
                );
                const headPitchCorrection = new THREE.Quaternion().setFromAxisAngle(
                    new THREE.Vector3(1, 0, 0),
                    calibration.headPitchOffsetDegrees * Math.PI / 180
                );
                headGroup.quaternion.copy(scaledHeadRotation.multiply(headPitchCorrection));
            }

            applyAstronautArmRotations(states);
            applyAstronautLegRotations(states);
            applyAstronautBendCorrections();

            bvhUi.frame.value = String(bvhFrame);
            bvhUi.frameLabel.textContent = `${bvhFrame + 1} / ${bvhData.frames.length}`;
            if (applyRigCorrections && characterTimeline) {
                characterTimeline.applyCorrectionsForSource(bvhData.sourceName);
            }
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
            if (characterTimeline) characterTimeline.pause();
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
            if (characterTimeline) characterTimeline.setBvhAvailable(true);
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
            if (characterTimeline) await characterTimeline.ready();
            const existingAnimation = characterTimeline &&
                characterTimeline.getAnimationBySource(sourceName);
            activeBvhAnimationSource = sourceName;
            activeBvhAnimationScales = normalizeBvhAnimationScales(
                existingAnimation && existingAnimation.calibrationScales
            );
            updateBvhSettingsModeUi();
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
            if (characterTimeline) {
                const imported = await characterTimeline.importFrames({
                    autoplay: true
                });
                if (!imported) startBvhPlayback();
            } else {
                startBvhPlayback();
            }
        }

        async function captureBvhAsKeyframes() {
            if (!bvhData || !bvhData.frames.length) {
                throw new Error('Muat atau pilih animasi BVH terlebih dahulu.');
            }
            if (bvhData.frames.length > 5000) {
                throw new Error('BVH memiliki lebih dari 5000 frame; pilih klip yang lebih pendek.');
            }

            stopBvhPlayback();
            const restoreFrame = bvhFrame;
            const frames = [];
            const fps = 1 / bvhData.frameTime;
            for (let frameIndex = 0; frameIndex < bvhData.frames.length; frameIndex++) {
                applyBvhFrame(frameIndex, false);
                const pose = {};
                astronautAnimationGroups.forEach(({ id, object }) => {
                    pose[id] = {
                        position: object.position.toArray(),
                        quaternion: object.quaternion.toArray()
                    };
                });
                frames.push(pose);
                if (frameIndex > 0 && frameIndex % 40 === 0) {
                    await new Promise(resolve => requestAnimationFrame(resolve));
                }
            }
            applyBvhFrame(restoreFrame);
            return { name: bvhData.sourceName, fps, frames };
        }

        async function captureMixamoAsKeyframes(file) {
            if (!file || !/\.fbx$/i.test(file.name)) {
                throw new Error('Pilih file animasi berformat .fbx.');
            }
            if (typeof THREE.FBXLoader !== 'function') {
                throw new Error('FBXLoader Three.js r128 tidak tersedia.');
            }
            stopBvhPlayback();
            astronautAnimationRestPose.forEach((transform, id) => {
                const group = astronautAnimationGroups.find(item => item.id === id);
                if (!group) return;
                group.object.position.copy(transform.position);
                group.object.quaternion.copy(transform.quaternion);
            });
            astronautGroup.updateMatrixWorld(true);

            const source = new THREE.FBXLoader().parse(await file.arrayBuffer(), '');
            if (!source.animations || source.animations.length !== 1) {
                throw new Error('FBX harus berisi tepat satu klip animasi.');
            }
            const clip = source.animations[0];
            const fps = 30;
            const duration = Number(clip.duration);
            if (!Number.isFinite(duration) || duration <= 0 ||
                Math.round(duration * fps) + 1 > 5000) {
                throw new Error('Durasi klip FBX harus lebih dari 0 dan maksimal 5000 frame.');
            }

            const normalizeBoneName = name => name
                .replace(/^mixamorig:?/i, '')
                .replace(/[^a-z0-9]/gi, '')
                .toLowerCase();
            const sourceBones = new Map();
            source.traverse(object => {
                if (object.isBone) sourceBones.set(normalizeBoneName(object.name), object);
            });
            const bindings = [
                ['Spine2', 'torsoGroup'],
                ['Head', 'headGroup'],
                ['RightShoulder', 'leftArmGroup'],
                ['RightArm', 'leftUpperArmGroup'],
                ['RightForeArm', 'leftLowerArmGroup'],
                ['RightHand', 'leftHandGroup'],
                ['LeftShoulder', 'rightArmGroup'],
                ['LeftArm', 'rightUpperArmGroup'],
                ['LeftForeArm', 'rightLowerArmGroup'],
                ['LeftHand', 'rightHandGroup'],
                ['RightUpLeg', 'leftLegGroup'],
                ['RightLeg', 'leftThighGroup'],
                ['RightFoot', 'leftShinGroup'],
                ['RightToeBase', 'leftFootGroup'],
                ['LeftUpLeg', 'rightLegGroup'],
                ['LeftLeg', 'rightThighGroup'],
                ['LeftFoot', 'rightShinGroup'],
                ['LeftToeBase', 'rightFootGroup']
            ].map(([sourceName, targetId]) => {
                const sourceBone = sourceBones.get(normalizeBoneName(sourceName));
                const targetGroup = astronautAnimationGroups.find(
                    group => group.legacyId === targetId
                );
                if (!sourceBone || !targetGroup) {
                    throw new Error(`FBX atau rig Chibi tidak memiliki pasangan ${sourceName} → ${targetId}.`);
                }
                return { sourceBone, targetGroup };
            }).sort((a, b) => {
                const depth = object => {
                    let result = 0;
                    for (let parent = object.parent; parent; parent = parent.parent) result++;
                    return result;
                };
                return depth(a.targetGroup.object) - depth(b.targetGroup.object);
            });

            source.updateMatrixWorld(true);
            const sourceRestWorld = new Map(bindings.map(({ sourceBone }) => {
                const quaternion = sourceBone.getWorldQuaternion(new THREE.Quaternion());
                return [sourceBone, quaternion];
            }));
            const targetRestWorld = new Map(bindings.map(({ targetGroup }) => [
                targetGroup,
                targetGroup.object.getWorldQuaternion(new THREE.Quaternion())
            ]));
            const mixer = new THREE.AnimationMixer(source);
            const action = mixer.clipAction(clip);
            action.setLoop(THREE.LoopOnce, 1);
            action.clampWhenFinished = true;
            action.play();

            const frameCount = Math.round(duration * fps) + 1;
            const frames = [];
            for (let frameIndex = 0; frameIndex < frameCount; frameIndex++) {
                const sampleTime = Math.min(frameIndex / fps, duration);
                mixer.setTime(sampleTime);
                source.updateMatrixWorld(true);
                astronautAnimationRestPose.forEach((transform, id) => {
                    const group = astronautAnimationGroups.find(item => item.id === id);
                    if (!group) return;
                    group.object.position.copy(transform.position);
                    group.object.quaternion.copy(transform.quaternion);
                });
                astronautGroup.updateMatrixWorld(true);

                bindings.forEach(({ sourceBone, targetGroup }) => {
                    const sourceAnimatedWorld = sourceBone.getWorldQuaternion(
                        new THREE.Quaternion()
                    );
                    const worldDelta = sourceAnimatedWorld
                        .multiply(sourceRestWorld.get(sourceBone).clone().invert());
                    const targetWorld = worldDelta.multiply(targetRestWorld.get(targetGroup));
                    const parentWorld = targetGroup.object.parent.getWorldQuaternion(
                        new THREE.Quaternion()
                    );
                    targetGroup.object.quaternion.copy(
                        parentWorld.invert().multiply(targetWorld).normalize()
                    );
                    targetGroup.object.updateMatrixWorld(true);
                });

                const pose = {};
                astronautAnimationGroups.forEach(({ id, object }) => {
                    pose[id] = {
                        position: object.position.toArray(),
                        quaternion: object.quaternion.toArray()
                    };
                });
                frames.push(pose);
                if (frameIndex > 0 && frameIndex % 40 === 0) {
                    await new Promise(resolve => requestAnimationFrame(resolve));
                }
            }
            mixer.stopAllAction();
            return { name: file.name, source: file.name, fps, frames };
        }

        function scheduleBvhAnimationRebake() {
            if (!activeAnimationMatchesBvh()) {
                bvhUi.calibrationStatus.textContent =
                    'Muat BVH sumber klip aktif untuk menerapkan skala animasinya.';
                return;
            }
            bvhUi.calibrationStatus.textContent =
                'Menghitung ulang pose timeline dengan skala animasi...';
            if (bvhAnimationRebakeTimer !== null) {
                clearTimeout(bvhAnimationRebakeTimer);
            }
            bvhAnimationRebakeTimer = setTimeout(async () => {
                bvhAnimationRebakeTimer = null;
                if (bvhAnimationRebakeInProgress) {
                    bvhAnimationRebakeQueued = true;
                    return;
                }
                bvhAnimationRebakeInProgress = true;
                bvhAnimationRebakeQueued = false;
                bvhScalesForCurrentBake = { ...activeBvhAnimationScales };
                try {
                    const imported = await characterTimeline.importFrames({
                        preserveTime: true,
                        autoplay: characterTimeline.isPlaying()
                    });
                    if (!imported) {
                        throw new Error('Timeline tidak dapat memperbarui klip BVH aktif.');
                    }
                    bvhUi.calibrationStatus.textContent =
                        'Skala animasi diterapkan live. Tekan Simpan JSON untuk menyimpannya.';
                } catch (error) {
                    bvhUi.calibrationStatus.textContent =
                        `Skala animasi gagal diterapkan: ${error.message}`;
                } finally {
                    bvhScalesForCurrentBake = null;
                    bvhAnimationRebakeInProgress = false;
                    if (bvhAnimationRebakeQueued) scheduleBvhAnimationRebake();
                }
            }, 180);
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
            rigSelectionMarker = new THREE.Mesh(
                new THREE.SphereGeometry(0.055, 12, 8),
                new THREE.MeshBasicMaterial({
                    color: 0xfff06a,
                    depthTest: false,
                    depthWrite: false
                })
            );
            rigSelectionMarker.visible = false;
            rigSelectionMarker.renderOrder = 10;
            scene.add(rigSelectionMarker);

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
            characterTimeline = window.CharacterAnimationTimeline.create({
                THREE,
                container: document.getElementById('animation-timeline'),
                groups: astronautAnimationGroups,
                boneLengths: astronautAnimationBoneLengths,
                saveGlobalCorrections: persistAstronautCalibration,
                importBvhFrames: captureBvhAsKeyframes,
                importFbxFrames: captureMixamoAsKeyframes,
                onCorrectionsChange() {
                    if (!bvhData) return false;
                    applyBvhFrame(bvhFrame);
                    return true;
                },
                onSelectGroup(group) {
                    selectedAnimationGroup = group.object;
                    rigSelectionMarker.visible = true;
                },
                onAnimationChange: syncActiveBvhAnimation,
                onActivate() {
                    stopBvhPlayback();
                    isIdleActive = false;
                    if (bvhSkeletonHelper) bvhSkeletonHelper.visible = false;
                    bvhUi.showSkeleton.checked = false;
                    const idleButton = document.getElementById('btn-toggle-idle');
                    idleButton.disabled = true;
                    document.getElementById('idle-text').textContent = 'Timeline: Aktif';
                    document.getElementById('idle-indicator').classList.remove('bg-emerald-500');
                    document.getElementById('idle-indicator').classList.add('bg-slate-400');
                }
            });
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

            const canvas = renderer.domElement;
            let screenPanPointerId = null;
            let screenPanLast = null;
            let screenPanControlsEnabled = true;
            const finishScreenPan = event => {
                if (screenPanPointerId === null ||
                    (event && event.pointerId !== undefined &&
                        event.pointerId !== screenPanPointerId)) return;
                if (canvas.hasPointerCapture(screenPanPointerId)) {
                    canvas.releasePointerCapture(screenPanPointerId);
                }
                screenPanPointerId = null;
                screenPanLast = null;
                controls.enabled = screenPanControlsEnabled;
            };
            canvas.addEventListener('pointerdown', event => {
                if (!event.ctrlKey || event.button !== 0 || !event.isPrimary) return;
                event.preventDefault();
                screenPanPointerId = event.pointerId;
                screenPanLast = { x: event.clientX, y: event.clientY };
                screenPanControlsEnabled = controls.enabled;
                controls.enabled = false;
                canvas.setPointerCapture(event.pointerId);
            });
            canvas.addEventListener('pointermove', event => {
                if (event.pointerId !== screenPanPointerId || !screenPanLast) return;
                event.preventDefault();
                const deltaX = event.clientX - screenPanLast.x;
                const deltaY = event.clientY - screenPanLast.y;
                screenPanLast = { x: event.clientX, y: event.clientY };

                const viewDirection = camera.getWorldDirection(new THREE.Vector3());
                const screenRight = new THREE.Vector3()
                    .crossVectors(viewDirection, camera.up)
                    .normalize();
                const screenUp = new THREE.Vector3()
                    .crossVectors(screenRight, viewDirection)
                    .normalize();
                const distance = camera.position.distanceTo(controls.target);
                const unitsPerPixel = 2 * distance *
                    Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) /
                    Math.max(1, canvas.clientHeight);
                const pan = screenRight.multiplyScalar(-deltaX * unitsPerPixel)
                    .add(screenUp.multiplyScalar(deltaY * unitsPerPixel));
                camera.position.add(pan);
                controls.target.add(pan);
                controls.update();
            });
            canvas.addEventListener('pointerup', finishScreenPan);
            canvas.addEventListener('pointercancel', finishScreenPan);
            window.addEventListener('blur', () => finishScreenPan());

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
            bvhUi.modeGlobal.addEventListener('click', () => {
                bvhSettingsMode = 'global';
                updateBvhSettingsModeUi();
            });
            bvhUi.modeAnimation.addEventListener('click', () => {
                if (bvhUi.modeAnimation.disabled) return;
                bvhSettingsMode = 'animation';
                updateBvhSettingsModeUi();
            });
            [
                ['arm', bvhUi.bendArm, 'armBend'],
                ['leg', bvhUi.bendLeg, 'legBend'],
                ['torso', bvhUi.bendTorso, 'torsoBend']
            ].forEach(([group, input, scaleKey]) => {
                input.addEventListener('input', () => {
                    if (bvhSettingsMode === 'animation') {
                        activeBvhAnimationScales[scaleKey] = Number(input.value) / 100;
                        if (!characterTimeline.setActiveCalibrationScales(activeBvhAnimationScales)) {
                            bvhUi.calibrationStatus.textContent =
                                'Pilih klip BVH aktif sebelum mengubah skala animasi.';
                            return;
                        }
                        if (bvhData) applyBvhFrame(bvhFrame);
                        scheduleBvhAnimationRebake();
                        return;
                    }
                    bvhBends[group] = Number(input.value);
                    persistBvhBends();
                    if (bvhData) applyBvhFrame(bvhFrame);
                });
            });

            [
                ['actorRotationScale', bvhUi.actorRotationScale, value => value / 100, 'actorRotationScale'],
                ['headRotationScale', bvhUi.headRotationScale, value => value / 100, 'headRotationScale'],
                ['headPitchOffsetDegrees', bvhUi.headPitchOffset, value => value, 'headPitchOffset'],
                ['footRotationScale', bvhUi.footRotationScale, value => value / 100, 'footRotationScale'],
                ['legLowering', bvhUi.legLowering, value => value / 100, 'legLowering'],
                ['headDepthOffsetMeters', bvhUi.headDepthOffset, value => value / 100, 'headDepthOffset']
            ].forEach(([key, input, convert, scaleKey]) => {
                input.addEventListener('input', () => {
                    if (bvhSettingsMode === 'animation') {
                        activeBvhAnimationScales[scaleKey] = Number(input.value) / 100;
                        if (!characterTimeline.setActiveCalibrationScales(activeBvhAnimationScales)) {
                            bvhUi.calibrationStatus.textContent =
                                'Pilih klip BVH aktif sebelum mengubah skala animasi.';
                            return;
                        }
                        if (bvhData) applyBvhFrame(bvhFrame);
                        scheduleBvhAnimationRebake();
                        return;
                    }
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

                torsoGroup.position.y = ASTRONAUT_TORSO_BASE_Y + breath * 0.025;
                headGroup.position.y = ASTRONAUT_HEAD_BASE_Y + breath * 0.035;
                headGroup.rotation.z = Math.sin(elapsed * 1.2) * 0.03;
                headGroup.rotation.y = Math.cos(elapsed * 0.9) * 0.04;

                astronautArmSegments.L.upper.rotation.z = 0.22 + breath * 0.045;
                astronautArmSegments.R.upper.rotation.z = -0.22 - breath * 0.045;
            }
            controls.update();
            updateRoomOcclusion();
            if (rigSelectionMarker && selectedAnimationGroup) {
                selectedAnimationGroup.getWorldPosition(rigSelectionMarker.position);
            }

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
