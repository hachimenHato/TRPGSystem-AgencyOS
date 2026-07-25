(function initAgencyDice(global) {
  'use strict';

  const SUPPORTED_DICE = new Set([4, 6, 8, 10, 12, 20]);
  const rendererState = {
    modulesPromise: null,
    animationFrame: 0,
    runId: 0,
    cleanup: null,
    restingRotations: new Map()
  };
  const controllerState = {
    user: null,
    api: null,
    toast: null,
    history: [],
    currentRoll: null,
    shownVersions: new Set(),
    editing: false,
    attached: false
  };
  const REST_LIMITS = Object.freeze({
    minFaceAlignment: 0.985,
    maxLinearSpeed: 0.2,
    maxAngularSpeed: 0.35
  });
  const EXTRA_COLLIDER_COORDS = Object.freeze({
    6: [
      -0.8, -0.8, 0.8, -0.8, 0.8, 0.8, -0.8, -0.8, -0.8, -0.8, 0.8, -0.8,
      0.8, -0.8, 0.8, 0.8, 0.8, 0.8, 0.8, -0.8, -0.8, 0.8, 0.8, -0.8
    ],
    8: [
      -1.371878, 0, 0, 0, -1.371878, 0, 0, 1.371878, 0,
      0, 0, 1.371878, 1.371878, 0, 0, 0, 0, -1.371878
    ],
    10: [
      0, -1.172751, 0, 0, 1.172751, 0, 1.122302, -0.123811, 0.364658,
      0.693621, 0.123811, 0.954687, 0, -0.123811, 1.180058,
      0.69362, -0.123811, -0.954687, 1.122302, 0.123811, -0.364658,
      0, 0.123811, -1.180058, -0.693621, -0.123811, -0.954687,
      -1.122301, -0.123811, 0.364658, -1.122301, 0.123811, -0.364658,
      -0.693621, 0.12381, 0.954687
    ],
    12: [
      -0.585502, -0.947024, 0.425393, -0.585502, -0.947024, -0.425393,
      0.361605, -0.223492, 1.113503, 0.223387, -0.947218, 0.688111,
      -0.947053, -0.223492, 0.688291, 0.223745, -0.947218, -0.687995,
      -0.947265, -0.223492, -0.687999, 1.170755, -0.223493, 0.000186,
      0.723468, -0.947218, 0.00019, 0.361605, -0.223492, -1.113503,
      -0.361954, 0.223492, 1.113389, -0.361605, 0.223492, -1.113503,
      -1.170755, 0.223493, 0.000186, -0.723468, 0.947218, 0.00019,
      -0.223745, 0.947218, -0.687995, 0.585405, 0.947218, -0.425095,
      0.947053, 0.223492, 0.688291, 0.947053, 0.223492, -0.688291,
      -0.223646, 0.94702, 0.6883, 0.585502, 0.947024, 0.425393
    ],
    20: [
      -1.355243, -0.262864, 0, -0.415876, -1.09821, 0.725756,
      -0.678737, 0.257012, 1.174309, -0.841197, 1.094606, 0,
      -0.678737, 0.257012, -1.174309, -0.415876, -1.09821, -0.725756,
      0.678737, -0.257012, 1.174309, 0.415876, 1.09821, 0.725756,
      0.415876, 1.09821, -0.725756, 0.678737, -0.257012, -1.174309,
      0.841197, -1.094606, 0, 1.355243, 0.262864, 0
    ]
  });

  function byId(id) {
    return document.getElementById(id);
  }

  function clampInteger(value, minimum, maximum) {
    const number = Number(value);
    const normalized = Number.isFinite(number) ? Math.trunc(number) : minimum;
    return Math.min(maximum, Math.max(minimum, normalized));
  }

  function adaptiveRenderPixelRatio(width, height, diceCount) {
    const crowded = diceCount >= 10;
    const deviceRatio = Math.max(1, Number(global.devicePixelRatio) || 1);
    const desiredRatio = Math.max(deviceRatio, crowded ? 1.35 : 1.65);
    const maximumRatio = crowded ? 1.75 : 2;
    const pixelBudget = crowded ? 2700000 : 3600000;
    const budgetRatio = Math.sqrt(pixelBudget / Math.max(1, width * height));
    return Math.max(1, Math.min(desiredRatio, maximumRatio, Math.max(1, budgetRatio)));
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function seededRandom(key) {
    let seed = 2166136261;
    const input = String(key || 'agency-dice');
    for (let index = 0; index < input.length; index += 1) {
      seed ^= input.charCodeAt(index);
      seed = Math.imul(seed, 16777619);
    }
    return () => {
      seed += 0x6d2b79f5;
      let value = seed;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  function getPhysicsModules() {
    if (rendererState.modulesPromise) return rendererState.modulesPromise;
    rendererState.modulesPromise = Promise.all([
      import('/node_modules/three/build/three.module.js'),
      import('/node_modules/@dimforge/rapier3d-compat/rapier.mjs'),
      import('/node_modules/three/examples/jsm/loaders/GLTFLoader.js')
    ]).then(async ([THREE, RAPIER, { GLTFLoader }]) => {
      await RAPIER.init({});
      const textureLoader = new THREE.TextureLoader();
      const gltfLoader = new GLTFLoader();
      const sidesList = [...SUPPORTED_DICE];
      const [numerals, ...models] = await Promise.all([
        textureLoader.loadAsync('/assets/dice/owlbear/numerals-60.png'),
        ...sidesList.map(sides => gltfLoader.loadAsync(`/assets/dice/owlbear/d${sides}-sharp.glb`))
      ]);
      const geometries = {};
      const locators = {};
      models.forEach((gltf, modelIndex) => {
        const sides = sidesList[modelIndex];
        const mesh = gltf.scene.getObjectByProperty('isMesh', true);
        if (!mesh?.geometry) throw new Error(`D${sides} model geometry is missing`);
        gltf.scene.updateMatrixWorld(true);
        const rootInverse = gltf.scene.matrixWorld.clone().invert();
        const geometry = mesh.geometry.clone();
        geometry.applyMatrix4(rootInverse.clone().multiply(mesh.matrixWorld));
        geometry.scale(0.56, 0.56, 0.56);
        geometry.computeVertexNormals();
        geometries[sides] = geometry;
        const faces = [];
        gltf.scene.traverse(object => {
          if (!object.name?.includes('_locator_')) return;
          const raw = Number(object.name.split('_').pop());
          const value = sides === 10 && raw === 0 ? 10 : raw;
          const position = object.getWorldPosition(new THREE.Vector3())
            .applyMatrix4(rootInverse)
            .multiplyScalar(0.56);
          faces.push({ value, normal: position.clone().normalize() });
        });
        faces.sort((left, right) => left.value - right.value);
        if (faces.length !== sides) throw new Error(`D${sides} result locators are incomplete`);
        locators[sides] = faces;
      });
      numerals.flipY = false;
      numerals.colorSpace = THREE.SRGBColorSpace;
      numerals.minFilter = THREE.LinearMipmapLinearFilter;
      numerals.magFilter = THREE.LinearFilter;
      numerals.generateMipmaps = true;
      numerals.needsUpdate = true;
      return { THREE, RAPIER, geometries, locators, numerals };
    }).catch(error => {
      rendererState.modulesPromise = null;
      throw error;
    });
    return rendererState.modulesPromise;
  }

  function d4Vertices(THREE) {
    const scale = 0.56;
    return [
      new THREE.Vector3(0, -0.635828, -1.269768).multiplyScalar(scale),
      new THREE.Vector3(-1.099651, -0.635829, 0.634884).multiplyScalar(scale),
      new THREE.Vector3(1.099651, -0.635829, 0.634884).multiplyScalar(scale),
      new THREE.Vector3(0, 1.159624, 0).multiplyScalar(scale)
    ];
  }

  function colliderVertices(THREE, sides) {
    if (sides === 4) return d4Vertices(THREE);
    const coordinates = EXTRA_COLLIDER_COORDS[sides];
    if (!coordinates) throw new Error(`Unsupported die D${sides}`);
    const vertices = [];
    for (let index = 0; index < coordinates.length; index += 3) {
      vertices.push(new THREE.Vector3(
        coordinates[index] * 0.56,
        coordinates[index + 1] * 0.56,
        coordinates[index + 2] * 0.56
      ));
    }
    return vertices;
  }

  function dieDefinition(THREE, assets, sides) {
    const geometry = assets.geometries[sides]?.clone();
    const labels = assets.locators[sides];
    if (!geometry || labels?.length !== sides) throw new Error(`D${sides} visual definition is unavailable`);
    const vertices = colliderVertices(THREE, sides);
    return {
      geometry,
      vertices,
      outcomes: sides === 4
        ? vertices.map(vertex => vertex.clone().normalize())
        : labels.map(label => label.normal.clone())
    };
  }

  function dieMaterial(THREE, texture, baseDie, performanceMode) {
    const Material = performanceMode ? THREE.MeshLambertMaterial : THREE.MeshStandardMaterial;
    const material = new Material({
      map: texture,
      color: 0xffffff,
      emissive: 0x101518,
      emissiveIntensity: 0.04,
      ...(performanceMode ? {} : { roughness: 0.56, metalness: 0.02 })
    });
    material.onBeforeCompile = shader => {
      if (baseDie) {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vAgencyLocalPosition;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAgencyLocalPosition = position;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vAgencyLocalPosition;')
          .replace('#include <map_fragment>', `
            #include <map_fragment>
            float redVertexWeight = dot(vAgencyLocalPosition, vec3(0.811946, -0.331525, 0.468777)) + 0.215289;
            float redCorner = smoothstep(0.485, 0.515, redVertexWeight);
            float sourceLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
            float numeral = 1.0 - smoothstep(0.08, 0.42, sourceLuma);
            vec3 graySurface = mix(vec3(0.24, 0.28, 0.30), vec3(0.99), numeral);
            vec3 redSurface = mix(vec3(0.70, 0.018, 0.045), vec3(0.99), numeral);
            diffuseColor.rgb = mix(graySurface, redSurface, redCorner);
          `);
      } else {
        shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `
          #include <map_fragment>
          float sourceLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
          float numeral = 1.0 - smoothstep(0.08, 0.42, sourceLuma);
          diffuseColor.rgb = mix(vec3(0.24, 0.28, 0.30), vec3(0.99), numeral);
        `);
      }
    };
    material.customProgramCacheKey = () => `agency-dice-${baseDie ? 'red-d4' : 'gray'}-${performanceMode ? 'fast' : 'pbr'}-v2`;
    return material;
  }

  function createVisualDie(THREE, assets, spec, performanceMode) {
    const group = new THREE.Group();
    const material = dieMaterial(THREE, assets.numerals, spec.kind === 'base', performanceMode);
    const mesh = new THREE.Mesh(spec.definition.geometry.clone(), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    return group;
  }

  function createTrayTexture(THREE, aspect) {
    const canvas = document.createElement('canvas');
    canvas.width = aspect < 0.9 ? 720 : 1280;
    canvas.height = aspect < 0.9 ? 1280 : 720;
    const context = canvas.getContext('2d');
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = 'rgba(18, 52, 48, 0.18)';
    context.fillRect(0, 0, canvas.width, canvas.height);
    for (let x = 0; x <= canvas.width; x += 64) {
      context.strokeStyle = x % 256 === 0 ? 'rgba(232, 241, 238, 0.13)' : 'rgba(232, 241, 238, 0.045)';
      context.beginPath();
      context.moveTo(x + 0.5, 0);
      context.lineTo(x + 0.5, canvas.height);
      context.stroke();
    }
    for (let y = 0; y <= canvas.height; y += 64) {
      context.strokeStyle = y % 256 === 0 ? 'rgba(232, 241, 238, 0.13)' : 'rgba(232, 241, 238, 0.045)';
      context.beginPath();
      context.moveTo(0, y + 0.5);
      context.lineTo(canvas.width, y + 0.5);
      context.stroke();
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    return texture;
  }

  function disposeScene(scene, textures, renderer) {
    scene?.traverse(object => {
      object.geometry?.dispose?.();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      materials.filter(Boolean).forEach(material => material.dispose?.());
    });
    Object.values(textures || {}).forEach(texture => texture.dispose?.());
    renderer?.dispose?.();
  }

  function layoutCenters(count, portrait) {
    const columns = portrait ? 2 : count <= 6 ? 3 : 4;
    const rows = Math.ceil(count / columns);
    const spacingX = portrait ? 3.1 : count <= 6 ? 3.35 : 3.05;
    const spacingZ = portrait
      ? (rows <= 3 ? 2.45 : Math.min(2.25, 8.2 / Math.max(1, rows - 1)))
      : (rows <= 2 ? 2.9 : 2.25);
    return Array.from({ length: count }, (_, index) => {
      const row = Math.floor(index / columns);
      const column = index % columns;
      const rowCount = Math.min(columns, count - row * columns);
      return {
        x: (column - (rowCount - 1) / 2) * spacingX,
        z: (row - (rows - 1) / 2) * spacingZ
      };
    });
  }

  function makeCollider(RAPIER, vertices) {
    const points = new Float32Array(vertices.flatMap(vertex => [vertex.x, vertex.y, vertex.z]));
    const collider = RAPIER.ColliderDesc.convexHull(points);
    if (!collider) throw new Error('Unable to create convex die collider');
    return collider.setDensity(1.18).setFriction(0.74).setRestitution(0.34);
  }

  function addCellBounds(RAPIER, world) {
    const halfX = 1.58;
    const halfZ = 1.22;
    const fixed = (x, y, z, sizeX, sizeY, sizeZ) => {
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(sizeX, sizeY, sizeZ)
          .setTranslation(x, y, z)
          .setFriction(0.76)
          .setRestitution(0.3)
      );
    };
    fixed(0, -0.12, 0, halfX, 0.12, halfZ);
    fixed(-halfX, 0.9, 0, 0.08, 1, halfZ);
    fixed(halfX, 0.9, 0, 0.08, 1, halfZ);
    fixed(0, 0.9, -halfZ, halfX, 1, 0.08);
    fixed(0, 0.9, halfZ, halfX, 1, 0.08);
  }

  function readResult(THREE, rotation, outcomes) {
    const quaternion = new THREE.Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
    let value = 1;
    let alignment = -Infinity;
    outcomes.forEach((outcome, index) => {
      const height = outcome.clone().normalize().applyQuaternion(quaternion).y;
      if (height > alignment) {
        alignment = height;
        value = index + 1;
      }
    });
    return { value, alignment };
  }

  function hullFaceNormals(THREE, vertices) {
    const centroid = vertices.reduce((sum, vertex) => sum.add(vertex), new THREE.Vector3())
      .multiplyScalar(1 / vertices.length);
    const faces = [];
    const epsilon = 0.001;
    for (let first = 0; first < vertices.length - 2; first += 1) {
      for (let second = first + 1; second < vertices.length - 1; second += 1) {
        for (let third = second + 1; third < vertices.length; third += 1) {
          const a = vertices[first];
          const normal = new THREE.Vector3().subVectors(vertices[second], a)
            .cross(new THREE.Vector3().subVectors(vertices[third], a));
          if (normal.lengthSq() < 1e-8) continue;
          normal.normalize();
          const plane = normal.dot(a);
          let positive = false;
          let negative = false;
          vertices.forEach(vertex => {
            const distance = normal.dot(vertex) - plane;
            if (distance > epsilon) positive = true;
            if (distance < -epsilon) negative = true;
          });
          if (positive && negative) continue;
          if (plane - normal.dot(centroid) < 0) normal.negate();
          const outwardPlane = normal.dot(a);
          if (faces.some(face => face.normal.dot(normal) > 0.9995 && Math.abs(face.plane - outwardPlane) < epsilon)) continue;
          faces.push({ normal: normal.clone(), plane: outwardPlane });
        }
      }
    }
    return faces.map(face => face.normal);
  }

  function restingRotations(THREE, cacheKey, vertices, outcomes) {
    if (rendererState.restingRotations.has(cacheKey)) return rendererState.restingRotations.get(cacheKey);
    const rotations = Array(outcomes.length).fill(null);
    const down = new THREE.Vector3(0, -1, 0);
    hullFaceNormals(THREE, vertices).forEach(normal => {
      const rotation = new THREE.Quaternion().setFromUnitVectors(normal, down);
      const result = readResult(THREE, rotation, outcomes);
      if (!rotations[result.value - 1]) rotations[result.value - 1] = rotation;
    });
    const completed = rotations.map((rotation, index) => rotation || new THREE.Quaternion().setFromUnitVectors(
      outcomes[index].clone().normalize(),
      new THREE.Vector3(0, 1, 0)
    ));
    rendererState.restingRotations.set(cacheKey, completed);
    return completed;
  }

  function makeThrowState(THREE, random, target, restRotations, mode) {
    const rotation = (restRotations[target - 1] || restRotations[0]).clone();
    rotation.premultiply(new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      random() * Math.PI * 2
    ));
    if (mode === 'energetic') {
      const direction = random() * Math.PI * 2;
      rotation.premultiply(new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(Math.cos(direction), 0, Math.sin(direction)),
        (random() - 0.5) * 0.24
      ));
    }
    const energetic = mode === 'energetic';
    const stable = mode === 'stable';
    const travelAngle = random() * Math.PI * 2;
    const travelSpeed = energetic ? 3.2 + random() * 1.7 : stable ? 1.35 + random() * 0.65 : 0.45;
    const spinDirection = random() < 0.5 ? -1 : 1;
    return {
      position: {
        x: (random() - 0.5) * 0.48,
        y: energetic ? 1.55 + random() * 0.4 : stable ? 0.9 + random() * 0.08 : 0.82,
        z: (random() - 0.5) * 0.42
      },
      rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w },
      linearVelocity: {
        x: Math.cos(travelAngle) * travelSpeed,
        y: energetic ? 0.35 + random() * 0.45 : stable ? 0.12 : 0,
        z: Math.sin(travelAngle) * travelSpeed
      },
      angularVelocity: energetic
        ? { x: (random() - 0.5) * 3.2, y: spinDirection * (11 + random() * 8), z: (random() - 0.5) * 3.2 }
        : stable
          ? { x: (random() - 0.5) * 0.18, y: spinDirection * (7 + random() * 5), z: (random() - 0.5) * 0.18 }
          : { x: 0, y: spinDirection * 3.5, z: 0 }
    };
  }

  function makeSimulation(RAPIER, vertices, initial) {
    const world = new RAPIER.World({ x: 0, y: -13.8, z: 0 });
    world.timestep = 1 / 120;
    addCellBounds(RAPIER, world);
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(initial.position.x, initial.position.y, initial.position.z)
        .setRotation(initial.rotation)
        .setLinvel(initial.linearVelocity.x, initial.linearVelocity.y, initial.linearVelocity.z)
        .setAngvel(initial.angularVelocity)
        .setLinearDamping(0.24)
        .setAngularDamping(0.32)
        .setCanSleep(true)
        .setCcdEnabled(true)
    );
    world.createCollider(makeCollider(RAPIER, vertices), body);
    return { world, body };
  }

  function simulateCandidate(THREE, RAPIER, spec, initial, totalSteps) {
    const simulation = makeSimulation(RAPIER, spec.vertices, initial);
    for (let step = 0; step < totalSteps; step += 1) simulation.world.step();
    const result = readResult(THREE, simulation.body.rotation(), spec.outcomes);
    const linear = simulation.body.linvel();
    const angular = simulation.body.angvel();
    const measured = {
      ...result,
      linearSpeed: Math.hypot(linear.x, linear.y, linear.z),
      angularSpeed: Math.hypot(angular.x, angular.y, angular.z)
    };
    simulation.world.free();
    return measured;
  }

  function minimumAlignment(spec) {
    if (spec.kind !== 'extra') return REST_LIMITS.minFaceAlignment;
    if (spec.sides === 20) return 0.91;
    if (spec.sides === 10) return 0.95;
    return REST_LIMITS.minFaceAlignment;
  }

  function solveThrows(THREE, RAPIER, specs, key, totalSteps) {
    const random = seededRandom(`${key}:agency-natural-roll-v7`);
    return specs.map(spec => {
      let best = null;
      const test = initial => {
        const result = simulateCandidate(THREE, RAPIER, spec, initial, totalSteps);
        if (result.value !== spec.targetValue) return false;
        const score = result.alignment - result.linearSpeed * 0.08 - result.angularSpeed * 0.06;
        if (!best || score > best.score) best = { initial, score };
        return result.alignment >= minimumAlignment(spec)
          && result.linearSpeed <= REST_LIMITS.maxLinearSpeed
          && result.angularSpeed <= REST_LIMITS.maxAngularSpeed;
      };
      const attempts = specs.length > 9 ? [5, 3, 3] : [8, 4, 4];
      for (const [mode, count] of [['energetic', attempts[0]], ['stable', attempts[1]], ['safe', attempts[2]]]) {
        for (let index = 0; index < count; index += 1) {
          const initial = makeThrowState(THREE, random, spec.targetValue, spec.restRotations, mode);
          if (test(initial)) return initial;
        }
      }
      if (best) return best.initial;
      throw new Error(`Unable to solve synchronized D${spec.sides} value ${spec.targetValue}`);
    });
  }

  function buildTrajectories(THREE, RAPIER, specs, initialStates, totalSteps) {
    const sampleEvery = 4;
    const simulations = specs.map((spec, index) => ({
      ...makeSimulation(RAPIER, spec.vertices, initialStates[index]),
      spec,
      samples: []
    }));
    const capture = simulation => {
      const position = simulation.body.translation();
      const rotation = simulation.body.rotation();
      simulation.samples.push({
        position: [position.x, position.y, position.z],
        rotation: [rotation.x, rotation.y, rotation.z, rotation.w]
      });
    };
    simulations.forEach(capture);
    for (let step = 1; step <= totalSteps; step += 1) {
      simulations.forEach(simulation => simulation.world.step());
      if (step % sampleEvery === 0 || step === totalSteps) simulations.forEach(capture);
    }
    return simulations.map(simulation => {
      const linear = simulation.body.linvel();
      const angular = simulation.body.angvel();
      const rest = {
        ...readResult(THREE, simulation.body.rotation(), simulation.spec.outcomes),
        linearSpeed: Math.hypot(linear.x, linear.y, linear.z),
        angularSpeed: Math.hypot(angular.x, angular.y, angular.z)
      };
      simulation.world.free();
      return { samples: simulation.samples, rest };
    });
  }

  function stopRenderer() {
    rendererState.runId += 1;
    global.cancelAnimationFrame(rendererState.animationFrame);
    rendererState.cleanup?.();
    rendererState.cleanup = null;
  }

  async function playPhysicalDice(options) {
    stopRenderer();
    const runId = rendererState.runId;
    const stage = byId('agencyDiceStage');
    const canvas = byId('agencyDiceCanvas');
    if (!stage || !canvas) {
      global.setTimeout(options.onComplete, options.duration || 2400);
      return;
    }
    const baseValues = Array.from({ length: 6 }, (_, index) => clampInteger(options.values?.[index], 1, 4));
    const extras = (Array.isArray(options.extraDice) ? options.extraDice : [])
      .slice(0, 6)
      .map(item => {
        const sides = SUPPORTED_DICE.has(Number(item?.sides)) ? Number(item.sides) : 4;
        return { sides, value: clampInteger(item?.value, 1, sides) };
      });
    const duration = Math.max(1700, Number(options.duration) || 2400) + extras.length * 70;
    const modules = await getPhysicsModules();
    if (runId !== rendererState.runId) return;
    const { THREE, RAPIER } = modules;
    const rawSpecs = [
      ...baseValues.map(value => ({ kind: 'base', sides: 4, targetValue: value })),
      ...extras.map(item => ({ kind: 'extra', sides: item.sides, targetValue: item.value }))
    ];
    const specs = rawSpecs.map(spec => {
      const definition = dieDefinition(THREE, modules, spec.sides);
      return {
        ...spec,
        definition,
        vertices: definition.vertices,
        outcomes: definition.outcomes,
        restRotations: restingRotations(
          THREE,
          `${spec.kind}:d${spec.sides}`,
          definition.vertices,
          definition.outcomes
        )
      };
    });
    const totalSteps = 480;
    const initialStates = solveThrows(THREE, RAPIER, specs, options.key, totalSteps);
    const trajectories = buildTrajectories(THREE, RAPIER, specs, initialStates, totalSteps);
    if (runId !== rendererState.runId) return;

    const rect = stage.getBoundingClientRect();
    const width = Math.max(480, Math.floor(rect.width || 960));
    const height = Math.max(280, Math.floor(rect.height || 500));
    const performanceMode = specs.length >= 10;
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      precision: 'highp',
      powerPreference: 'high-performance'
    });
    const pixelRatio = adaptiveRenderPixelRatio(width, height, specs.length);
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 1;
    renderer.shadowMap.enabled = !performanceMode;
    if (!performanceMode) renderer.shadowMap.type = THREE.PCFShadowMap;
    modules.numerals.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    modules.numerals.needsUpdate = true;

    const scene = new THREE.Scene();
    const aspect = width / height;
    const portrait = aspect < 0.9;
    const viewHeight = portrait ? 10.4 : Math.max(7.1, 11.4 / aspect);
    const viewWidth = viewHeight * aspect;
    const camera = new THREE.OrthographicCamera(
      -viewWidth / 2,
      viewWidth / 2,
      viewHeight / 2,
      -viewHeight / 2,
      0.1,
      30
    );
    camera.position.set(0, 12, 0);
    camera.up.set(0, 0, -1);
    camera.lookAt(0, 0, 0);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x263129, 1.65));
    const keyLight = new THREE.DirectionalLight(0xfffbf3, 2.4);
    keyLight.position.set(-2.4, 10, -2.2);
    keyLight.castShadow = !performanceMode;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.radius = 3;
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xd8e8dd, 0.75);
    fillLight.position.set(4.5, 6, 3.8);
    scene.add(fillLight);

    const trayTexture = createTrayTexture(THREE, aspect);
    const tray = new THREE.Mesh(
      new THREE.PlaneGeometry(viewWidth + 1, viewHeight + 1),
      new THREE.MeshBasicMaterial({
        map: trayTexture,
        transparent: true,
        opacity: 0.26,
        depthWrite: false,
        toneMapped: false
      })
    );
    tray.rotation.x = -Math.PI / 2;
    tray.position.y = -0.13;
    scene.add(tray);

    const centers = layoutCenters(specs.length, portrait);
    const dice = specs.map((spec, index) => {
      const group = createVisualDie(THREE, modules, spec, performanceMode);
      scene.add(group);
      return {
        ...spec,
        group,
        center: centers[index],
        trajectory: trajectories[index],
        nextQuaternion: new THREE.Quaternion()
      };
    });

    canvas.dataset.expectedPhysicsValues = specs.map(spec => spec.targetValue).join(',');
    canvas.dataset.renderedDiceCount = String(specs.length);
    canvas.dataset.renderedExtraDiceCount = String(extras.length);
    canvas.dataset.renderPixelRatio = pixelRatio.toFixed(2);
    canvas.dataset.renderAntialias = 'true';

    let disposed = false;
    let previous = performance.now();
    let elapsed = 0;
    rendererState.cleanup = () => {
      if (disposed) return;
      disposed = true;
      global.cancelAnimationFrame(rendererState.animationFrame);
      disposeScene(scene, { trayTexture }, renderer);
    };

    const renderFrame = now => {
      if (disposed || runId !== rendererState.runId) return;
      elapsed += Math.min(120, Math.max(0, now - previous));
      previous = now;
      const progress = Math.min(1, elapsed / duration);
      dice.forEach(die => {
        const samples = die.trajectory.samples;
        const location = progress * (samples.length - 1);
        const firstIndex = Math.floor(location);
        const secondIndex = Math.min(samples.length - 1, firstIndex + 1);
        const blend = location - firstIndex;
        const first = samples[firstIndex];
        const second = samples[secondIndex];
        die.group.position.set(
          die.center.x + first.position[0] + (second.position[0] - first.position[0]) * blend,
          first.position[1] + (second.position[1] - first.position[1]) * blend,
          die.center.z + first.position[2] + (second.position[2] - first.position[2]) * blend
        );
        die.group.quaternion
          .set(...first.rotation)
          .slerp(die.nextQuaternion.set(...second.rotation), blend);
      });
      renderer.render(scene, camera);
      if (progress < 1) {
        rendererState.animationFrame = global.requestAnimationFrame(renderFrame);
        return;
      }
      const rest = dice.map(die => die.trajectory.rest);
      canvas.dataset.finalPhysicsValues = rest.map(item => item.value).join(',');
      const mismatch = rest.some((item, index) => item.value !== specs[index].targetValue);
      if (mismatch) console.warn('Dice solver produced an unexpected rest state', { rest, specs });
      if (options.triple) {
        const canvasRect = canvas.getBoundingClientRect();
        const anchors = dice
          .filter(die => die.kind === 'base' && die.targetValue === 3)
          .slice(0, 3)
          .map(die => {
            const point = die.group.getWorldPosition(new THREE.Vector3()).project(camera);
            return {
              x: (point.x + 1) * canvasRect.width * 0.5,
              y: (1 - point.y) * canvasRect.height * 0.5
            };
          });
        spawnSublimation(anchors);
      }
      options.onComplete?.();
    };
    rendererState.animationFrame = global.requestAnimationFrame(renderFrame);
  }

  function spawnSublimation(anchors = []) {
    const overlay = byId('agencySublimationOverlay');
    if (!overlay) return;
    overlay.replaceChildren();
    const stage = byId('agencyDiceStage');
    const width = stage?.clientWidth || 900;
    const height = stage?.clientHeight || 480;
    const points = anchors.length ? anchors : [
      { x: width * 0.36, y: height * 0.58 },
      { x: width * 0.5, y: height * 0.48 },
      { x: width * 0.64, y: height * 0.58 }
    ];
    const fragment = document.createDocumentFragment();
    const svgNamespace = 'http://www.w3.org/2000/svg';
    points.forEach((point, index) => {
      for (let ring = 0; ring < 3; ring += 1) {
        const wave = document.createElementNS(svgNamespace, 'svg');
        wave.setAttribute('viewBox', '0 0 100 96');
        wave.setAttribute('aria-hidden', 'true');
        wave.classList.add('sublimation-wave');
        wave.style.left = `${point.x}px`;
        wave.style.top = `${point.y}px`;
        wave.style.animationDelay = `${index * 90 + ring * 150}ms`;
        const outline = document.createElementNS(svgNamespace, 'polygon');
        outline.setAttribute('points', '50,3 97,92 3,92');
        outline.setAttribute('vector-effect', 'non-scaling-stroke');
        wave.appendChild(outline);
        fragment.appendChild(wave);
      }
    });
    const center = points.reduce((sum, point) => ({
      x: sum.x + point.x / points.length,
      y: sum.y + point.y / points.length
    }), { x: 0, y: 0 });
    const flare = document.createElement('span');
    flare.className = 'sublimation-flare';
    flare.style.left = `${center.x}px`;
    flare.style.top = `${center.y}px`;
    fragment.appendChild(flare);
    const random = seededRandom(`${controllerState.currentRoll?.id}:sublimation`);
    const count = Math.min(90, Math.max(48, Math.floor(width / 12)));
    for (let index = 0; index < count; index += 1) {
      const origin = points[index % points.length];
      const particle = document.createElement('span');
      particle.className = 'sublimation-particle';
      particle.style.left = `${origin.x + (random() - 0.5) * 38}px`;
      particle.style.top = `${origin.y + (random() - 0.5) * 24}px`;
      particle.style.setProperty('--drift-x', `${(random() - 0.5) * width * 0.72}px`);
      particle.style.setProperty('--rise', `${height * (0.38 + random() * 0.58)}px`);
      particle.style.setProperty('--spin', `${(random() - 0.5) * 900}deg`);
      particle.style.setProperty('--delay', `${random() * 0.45}s`);
      particle.style.setProperty('--duration', `${1.25 + random() * 1.1}s`);
      fragment.appendChild(particle);
    }
    overlay.appendChild(fragment);
    global.setTimeout(() => overlay.replaceChildren(), 3000);
  }

  function normalizeExtraDice(value) {
    return (Array.isArray(value) ? value : []).map(item => {
      const sides = Number(item?.sides);
      return { sides, value: Number(item?.value) };
    }).filter(item => (
      SUPPORTED_DICE.has(item.sides)
      && Number.isInteger(item.value)
      && item.value >= 1
      && item.value <= item.sides
    ));
  }

  function normalizeRoll(raw) {
    const values = Array.from({ length: 6 }, (_, index) => clampInteger(raw?.values?.[index], 1, 4));
    const successCount = values.filter(value => value === 3).length;
    const intervened = Boolean(raw?.intervened);
    return {
      ...raw,
      values,
      extraDice: normalizeExtraDice(raw?.extraDice),
      originalValues: Array.isArray(raw?.originalValues) ? raw.originalValues.map(value => clampInteger(value, 1, 4)) : [],
      previousValues: Array.isArray(raw?.previousValues) ? raw.previousValues.map(value => clampInteger(value, 1, 4)) : [],
      originalExtraDice: normalizeExtraDice(raw?.originalExtraDice),
      previousExtraDice: normalizeExtraDice(raw?.previousExtraDice),
      successCount,
      intervened,
      isTripleSublimation: !intervened && successCount === 3
    };
  }

  function resultLabel(roll) {
    if (!roll?.successCount) return '失败！';
    if (roll.isTripleSublimation) return `三重升华！成功：${roll.successCount}`;
    return `成功：${roll.successCount}`;
  }

  function rollVersion(roll) {
    return `${roll.id}:${roll.interventionCount || 0}:${roll.values.join(',')}:${roll.extraDice.map(item => `${item.sides}:${item.value}`).join(',')}`;
  }

  function addHistory(raw) {
    const roll = normalizeRoll(raw);
    controllerState.history = [
      roll,
      ...controllerState.history.filter(item => String(item.id) !== String(roll.id))
    ].slice(0, 30);
    renderHistory();
  }

  function formatRollTime(value) {
    const date = new Date(value || Date.now());
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function diceChip(value, options = {}) {
    const classes = ['dice-chip'];
    if (value === 3 && !options.extra) classes.push('success');
    if (options.extra) classes.push('extra');
    if (options.changed) classes.push('changed');
    return `
      <span class="${classes.join(' ')}" ${options.extra ? `data-sides="${escapeHtml(options.sides)}"` : 'data-sides="4"'}>
        ${options.extra ? `<small>D${escapeHtml(options.sides)}</small>` : ''}
        <strong>${escapeHtml(value)}</strong>
      </span>
    `;
  }

  function renderHistory() {
    const list = byId('diceHistoryList');
    if (!list) return;
    if (!controllerState.history.length) {
      list.innerHTML = '<div class="dice-history-empty">暂无记录</div>';
      return;
    }
    list.innerHTML = controllerState.history.map(roll => {
      const roller = roll.rolledBy?.displayName || roll.rolledBy?.username || '机构系统';
      const fromValues = roll.previousValues.length ? roll.previousValues : roll.originalValues;
      const fromExtras = roll.previousExtraDice.length ? roll.previousExtraDice : roll.originalExtraDice;
      const change = roll.intervened && fromValues.length
        ? `
          <div class="dice-change">
            <div class="dice-change-values">${fromValues.map(value => diceChip(value)).join('')}${fromExtras.map(item => diceChip(item.value, { extra: true, sides: item.sides })).join('')}</div>
            <span class="dice-change-arrow">→</span>
            <div class="dice-change-values">
              ${roll.values.map((value, index) => diceChip(value, { changed: Number(value) !== Number(fromValues[index]) })).join('')}
              ${roll.extraDice.map((item, index) => diceChip(item.value, {
                extra: true,
                sides: item.sides,
                changed: Number(item.value) !== Number(fromExtras[index]?.value)
              })).join('')}
            </div>
          </div>
        `
        : '';
      return `
        <article class="dice-history-entry${roll.isTripleSublimation ? ' triple' : ''}">
          <div class="dice-history-meta">
            <strong>${escapeHtml(roller)}${roll.intervened ? '<span class="dice-history-badge">已干涉</span>' : ''}</strong>
            <time>${escapeHtml(formatRollTime(roll.createdAt))}</time>
          </div>
          <div class="dice-history-values">
            ${roll.values.map(value => diceChip(value)).join('')}
            ${roll.extraDice.map(item => diceChip(item.value, { extra: true, sides: item.sides })).join('')}
          </div>
          <div class="dice-history-result">${escapeHtml(resultLabel(roll))}</div>
          ${change}
        </article>
      `;
    }).join('');
  }

  function renderResultValues(roll, rolling = false) {
    const values = byId('agencyDiceValues');
    const result = byId('agencyDiceResult');
    const roller = byId('agencyDiceRoller');
    if (values) {
      values.innerHTML = [
        ...roll.values.map(value => rolling ? diceChip('•') : diceChip(value)),
        ...roll.extraDice.map(item => rolling
          ? diceChip('•', { extra: true, sides: item.sides })
          : diceChip(item.value, { extra: true, sides: item.sides }))
      ].join('');
    }
    if (result) result.textContent = rolling ? '判定中…' : resultLabel(roll);
    if (roller) {
      const name = roll.rolledBy?.displayName || roll.rolledBy?.username || '机构系统';
      roller.textContent = `${name} 发起 · ${formatRollTime(roll.createdAt)}`;
    }
  }

  function clearEditors() {
    controllerState.editing = false;
    const editors = byId('agencyDiceEditors');
    const button = byId('agencyDiceInterveneButton');
    if (editors) {
      editors.classList.remove('open');
      editors.replaceChildren();
    }
    if (button) {
      button.textContent = '骰点干预';
      button.classList.remove('confirming');
    }
  }

  function openResult(raw, force = false) {
    const roll = normalizeRoll(raw);
    const version = rollVersion(roll);
    addHistory(roll);
    if (!force && controllerState.shownVersions.has(version)) return;
    controllerState.shownVersions.add(version);
    controllerState.currentRoll = roll;
    clearEditors();
    byId('agencySublimationOverlay')?.replaceChildren();
    byId('agencyDiceLayer')?.classList.add('open');
    renderResultValues(roll, true);
    playPhysicalDice({
      values: roll.values,
      extraDice: roll.extraDice,
      duration: roll.animationMs || 2400,
      key: version,
      triple: roll.isTripleSublimation,
      onComplete: () => renderResultValues(roll, false)
    }).catch(error => {
      console.warn('3D dice rendering failed:', error);
      renderResultValues(roll, false);
    });
  }

  function closeResult() {
    clearEditors();
    stopRenderer();
    byId('agencySublimationOverlay')?.replaceChildren();
    byId('agencyDiceLayer')?.classList.remove('open');
  }

  function sameBaseValues(left, right) {
    return Array.isArray(left)
      && Array.isArray(right)
      && left.length === right.length
      && left.every((value, index) => Number(value) === Number(right[index]));
  }

  function sameExtraValues(left, right) {
    return Array.isArray(left)
      && Array.isArray(right)
      && left.length === right.length
      && left.every((item, index) => (
        Number(item?.sides) === Number(right[index]?.sides)
        && Number(item?.value) === Number(right[index]?.value)
      ));
  }

  function enterEditMode() {
    const roll = controllerState.currentRoll;
    if (!roll || controllerState.user?.role !== 'gm') return;
    controllerState.editing = true;
    const editors = byId('agencyDiceEditors');
    const button = byId('agencyDiceInterveneButton');
    if (!editors || !button) return;
    button.textContent = '确认干预';
    button.classList.add('confirming');
    const specs = [
      ...roll.values.map((value, index) => ({ key: `base-${index}`, die: 'D4', position: `机构骰 ${index + 1}`, sides: 4, value, extra: false })),
      ...roll.extraDice.map((item, index) => ({ key: `extra-${index}`, die: `D${item.sides}`, position: `额外骰 ${index + 1}`, sides: item.sides, value: item.value, extra: true }))
    ];
    editors.innerHTML = specs.map(spec => `
      <label class="agency-dice-editor${spec.extra ? ' extra' : ''}">
        <span class="agency-dice-editor-label"><b>${escapeHtml(spec.die)}</b><small>${escapeHtml(spec.position)}</small></span>
        <select data-dice-editor="${spec.key}" data-sides="${spec.sides}">
          ${Array.from({ length: spec.sides }, (_, index) => {
            const value = index + 1;
            return `<option value="${value}" ${value === spec.value ? 'selected' : ''}>${value}</option>`;
          }).join('')}
        </select>
      </label>
    `).join('');
    editors.classList.add('open');
    editors.querySelectorAll('[data-dice-editor]').forEach(select => {
      select.addEventListener('change', previewEditors);
    });
  }

  function editedValues() {
    const roll = controllerState.currentRoll;
    if (!roll) return { values: [], extraDice: [] };
    const values = roll.values.map((value, index) => clampInteger(
      byId('agencyDiceEditors')?.querySelector(`[data-dice-editor="base-${index}"]`)?.value ?? value,
      1,
      4
    ));
    const extraDice = roll.extraDice.map((item, index) => ({
      sides: item.sides,
      value: clampInteger(
        byId('agencyDiceEditors')?.querySelector(`[data-dice-editor="extra-${index}"]`)?.value ?? item.value,
        1,
        item.sides
      )
    }));
    return { values, extraDice };
  }

  function previewEditors() {
    const current = controllerState.currentRoll;
    if (!current) return;
    const edited = editedValues();
    renderResultValues(normalizeRoll({
      ...current,
      ...edited,
      intervened: true,
      isTripleSublimation: false
    }), false);
  }

  async function confirmIntervention() {
    const current = controllerState.currentRoll;
    if (!current) return;
    const edited = editedValues();
    if (sameBaseValues(edited.values, current.values) && sameExtraValues(edited.extraDice, current.extraDice)) {
      clearEditors();
      renderResultValues(current, false);
      return;
    }
    const button = byId('agencyDiceInterveneButton');
    if (button) button.disabled = true;
    try {
      const payload = await controllerState.api(`/api/agency-dice/rolls/${encodeURIComponent(current.id)}`, {
        method: 'PATCH',
        body: JSON.stringify(edited)
      });
      clearEditors();
      if (payload.unchanged) renderResultValues(current, false);
      else if (payload.roll && !global.AgencyOS.socket?.connected) openResult(payload.roll, true);
    } catch (error) {
      controllerState.toast?.('骰点干预失败', error.message, { kind: 'error' });
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function requestRoll() {
    const button = byId('agencyDiceButton');
    if (!controllerState.api || button?.disabled) return;
    if (button) button.disabled = true;
    try {
      const extraDiceSides = [...document.querySelectorAll('[data-extra-die][aria-pressed="true"]')]
        .map(toggle => Number(toggle.dataset.extraDie))
        .filter(sides => SUPPORTED_DICE.has(sides));
      const payload = await controllerState.api('/api/agency-dice/roll', {
        method: 'POST',
        body: JSON.stringify({ extraDiceSides })
      });
      document.querySelectorAll('[data-extra-die]').forEach(toggle => {
        toggle.setAttribute('aria-pressed', 'false');
      });
      if (payload.roll && !global.AgencyOS.socket?.connected) openResult(payload.roll);
    } catch (error) {
      controllerState.toast?.('机构骰子不可用', error.message, { kind: 'error' });
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function loadHistory() {
    if (!controllerState.api || !controllerState.user) return;
    try {
      const payload = await controllerState.api('/api/agency-dice/history?limit=30');
      controllerState.history = (Array.isArray(payload.rolls) ? payload.rolls : []).map(normalizeRoll);
      renderHistory();
    } catch (error) {
      if (byId('diceHistoryList')) {
        byId('diceHistoryList').innerHTML = `<div class="dice-history-empty">${escapeHtml(error.message || '记录加载失败')}</div>`;
      }
    }
  }

  async function clearHistory() {
    const button = byId('diceClearConfirmButton');
    if (button) button.disabled = true;
    try {
      await controllerState.api('/api/agency-dice/history', { method: 'DELETE' });
      controllerState.history = [];
      controllerState.shownVersions.clear();
      renderHistory();
      byId('diceClearLayer')?.classList.remove('open');
    } catch (error) {
      controllerState.toast?.('清空失败', error.message, { kind: 'error' });
    } finally {
      if (button) button.disabled = false;
    }
  }

  function attach(options = {}) {
    controllerState.user = options.user || null;
    controllerState.api = options.api;
    controllerState.toast = options.toast;
    byId('diceHistoryClearButton')?.classList.toggle('visible', controllerState.user?.role === 'gm');
    byId('agencyDiceInterveneButton')?.classList.toggle('visible', controllerState.user?.role === 'gm');
    getPhysicsModules().catch(error => console.warn('Dice assets could not be preloaded:', error));
    if (controllerState.attached) return;
    controllerState.attached = true;

    byId('agencyDiceButton')?.addEventListener('click', requestRoll);
    document.querySelectorAll('[data-extra-die]').forEach(toggle => {
      toggle.addEventListener('click', () => {
        const selected = toggle.getAttribute('aria-pressed') === 'true';
        toggle.setAttribute('aria-pressed', String(!selected));
      });
    });
    byId('agencyDiceCloseButton')?.addEventListener('click', closeResult);
    byId('agencyDiceInterveneButton')?.addEventListener('click', () => {
      if (controllerState.editing) confirmIntervention();
      else enterEditMode();
    });
    byId('diceHistoryClearButton')?.addEventListener('click', () => byId('diceClearLayer')?.classList.add('open'));
    byId('diceClearConfirmButton')?.addEventListener('click', clearHistory);
    byId('diceClearCancelButton')?.addEventListener('click', () => byId('diceClearLayer')?.classList.remove('open'));
    byId('diceClearCloseButton')?.addEventListener('click', () => byId('diceClearLayer')?.classList.remove('open'));

    global.addEventListener('agencyos:dice-rolled', event => {
      if (event.detail.roll) openResult(event.detail.roll);
    });
    global.addEventListener('agencyos:dice-intervened', event => {
      if (event.detail.roll) openResult(event.detail.roll, true);
    });
    global.addEventListener('agencyos:dice-history-cleared', () => {
      controllerState.history = [];
      controllerState.currentRoll = null;
      controllerState.shownVersions.clear();
      clearEditors();
      renderHistory();
    });
    global.addEventListener('agencyos:session-cleared', () => {
      stopRenderer();
      controllerState.user = null;
      controllerState.history = [];
      controllerState.currentRoll = null;
      controllerState.shownVersions.clear();
      renderHistory();
    });
  }

  global.AgencyDiceController = {
    attach,
    loadHistory,
    openResult,
    stop: stopRenderer
  };
})(window);
