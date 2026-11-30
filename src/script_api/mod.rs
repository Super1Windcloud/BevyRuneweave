//! Script-facing Runeweave APIs registered through BMS.

mod actor;
mod audio;
mod camera;
mod environment;
mod input;
mod network;
pub(crate) mod packs;
#[cfg(test)]
mod perf_baseline;
pub(crate) mod storage;
mod ui;

use std::{
    path::{Component as PathComponent, Path},
    sync::{
        Arc,
        atomic::{AtomicU32, Ordering},
    },
};

use bevy::{
    asset::{LoadState, RecursiveDependencyLoadState},
    ecs::{component::Mutable, query::QueryState},
    prelude::*,
    render::{Render, RenderApp, RenderSystems, render_resource::PipelineCache},
    sprite::Anchor,
    world_serialization::{WorldInstance, WorldInstanceSpawner},
};
use bevy_mod_scripting::{
    bindings::{
        FunctionCallContext, InteropError, ReflectReference, ScriptValue, WorldExtensions,
        WorldGuard,
    },
    core::event::ScriptDetachedEvent,
    prelude::{GlobalNamespace, NamespaceBuilder},
    script::ScriptAttachment,
};

use actor::{ScriptActor, scene_actor, scene_actor_ids, scene_actor_set};
use audio::{audio_clear, audio_play, audio_state, audio_stop, audio_update};
use camera::scene_set_camera_3d;

pub(crate) fn install_audio(app: &mut App) {
    audio::install(app);
}
use environment::scene_set_environment;
use input::{
    input_key_just_pressed, input_key_just_released, input_key_pressed, input_primary_pointer,
    input_primary_touch, input_touches, window_metrics,
};
use network::ScriptNetwork;
use storage::{
    ScriptStorage, clear_detached_storage_bindings, storage_read, storage_remove, storage_write,
};
use ui::{
    ScriptUiNode, ui_button_hovered, ui_button_just_pressed, ui_clear, ui_despawn, ui_set_font,
    ui_set_image, ui_set_style, ui_set_text, ui_spawn,
};

const MAX_ENTITY_ID_LENGTH: usize = 128;

/// Stable script-facing identity stored on a real Bevy entity.
#[derive(Component, Reflect, Clone, Debug, PartialEq, Eq)]
#[reflect(Component)]
pub(crate) struct ScriptEntityId(pub(crate) String);

/// Game state shared between scripts and Rust systems.
#[derive(Resource, Reflect, Clone, Debug, Default, PartialEq)]
#[reflect(Resource)]
pub struct ScriptGameState {
    /// Current score.
    pub score: i64,
    /// Remaining lives.
    pub lives: i64,
    /// Status message shown by the host.
    pub message: String,
}

#[derive(Component, Clone)]
struct ScriptOwnedBy(ScriptAttachment);

// Cache only Bevy query metadata. Components and ownership stay in the real World.
#[derive(Resource)]
struct SceneEntityQuery(QueryState<(Entity, &'static ScriptOwnedBy, &'static ScriptEntityId)>);

#[derive(Component, Clone)]
struct PendingScriptAnimation {
    graph: Handle<AnimationGraph>,
    node: AnimationNodeIndex,
    repeat: bool,
}

// A render-world signal for the latest submitted frame whose pipeline queue was drained.
#[derive(Resource, Default, Clone)]
struct RenderReadyFrame(Arc<AtomicU32>);

fn publish_render_ready_frame(
    cache: Res<PipelineCache>,
    ready: Res<RenderReadyFrame>,
    mut frame: Local<u32>,
) {
    *frame = frame.saturating_add(1);
    let value = if cache.waiting_pipelines().next().is_none() {
        *frame
    } else {
        0
    };
    ready.0.store(value, Ordering::Relaxed);
}

fn valid_entity_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= MAX_ENTITY_ID_LENGTH && !id.chars().any(char::is_control)
}

fn valid_asset_path(path: &str) -> bool {
    let path = path.strip_prefix("cache://").unwrap_or(path);
    if path.contains(['\\', ':']) {
        return false;
    }
    let path = Path::new(path);
    !path.as_os_str().is_empty()
        && !path.is_absolute()
        && path
            .components()
            .all(|component| matches!(component, PathComponent::Normal(_)))
}

fn text_anchor(value: &str) -> Anchor {
    match value {
        "bottom_left" => Anchor::BOTTOM_LEFT,
        "bottom_center" => Anchor::BOTTOM_CENTER,
        "bottom_right" => Anchor::BOTTOM_RIGHT,
        "center_left" => Anchor::CENTER_LEFT,
        "center_right" => Anchor::CENTER_RIGHT,
        "top_left" => Anchor::TOP_LEFT,
        "top_center" => Anchor::TOP_CENTER,
        "top_right" => Anchor::TOP_RIGHT,
        _ => Anchor::CENTER,
    }
}

fn current_script(
    context: &FunctionCallContext,
) -> Result<(WorldGuard<'_>, ScriptAttachment), InteropError> {
    let world = context.world()?;
    let attachment = world
        .current_attachment()
        .0
        .ok_or_else(|| InteropError::invariant("script API called without a current attachment"))?;
    Ok((world, attachment))
}

fn find_owned_entity(world: &mut World, owner: &ScriptAttachment, id: &str) -> Option<Entity> {
    if !world.contains_resource::<SceneEntityQuery>() {
        let query = world.query::<(Entity, &ScriptOwnedBy, &ScriptEntityId)>();
        world.insert_resource(SceneEntityQuery(query));
    }
    world.resource_scope(|world, mut query: Mut<SceneEntityQuery>| {
        query
            .0
            .iter(world)
            .find(|(_, candidate_owner, candidate_id)| {
                candidate_owner.0 == *owner && candidate_id.0 == id
            })
            .map(|(entity, _, _)| entity)
    })
}

/// Writes `value` only when it differs, so per-frame script syncs do not trigger
/// change detection (transform propagation, text relayout) for unchanged data.
pub(super) fn set_component_if_neq<C>(world: &mut World, entity: Entity, value: C)
where
    C: Component<Mutability = Mutable> + PartialEq,
{
    if let Some(mut current) = world.get_mut::<C>(entity) {
        current.set_if_neq(value);
    } else {
        world.entity_mut(entity).insert(value);
    }
}

fn scene_spawn(
    context: FunctionCallContext,
    id: String,
    x: f32,
    y: f32,
    z: f32,
) -> Result<bool, InteropError> {
    if !valid_entity_id(&id) {
        return Ok(false);
    }
    let (world, owner) = current_script(&context)?;
    world.with_world_mut(|world| {
        if let Some(entity) = find_owned_entity(world, &owner, &id) {
            set_component_if_neq(world, entity, Transform::from_xyz(x, y, z));
        } else {
            world.spawn((
                ScriptOwnedBy(owner),
                ScriptEntityId(id),
                Transform::from_xyz(x, y, z),
            ));
        }
        true
    })
}

fn scene_set_sprite(
    context: FunctionCallContext,
    id: String,
    path: String,
    width: f32,
    height: f32,
) -> Result<bool, InteropError> {
    if !valid_asset_path(&path) || width <= 0.0 || height <= 0.0 {
        return Ok(false);
    }
    let (world, owner) = current_script(&context)?;
    let asset_server = world
        .with_world(|raw_world| raw_world.get_resource::<AssetServer>().cloned())?
        .ok_or_else(|| InteropError::invariant("scene sprite API requires Bevy AssetPlugin"))?;
    let image = asset_server
        .load_builder()
        .with_settings(|settings: &mut bevy::image::ImageLoaderSettings| {
            settings.sampler = bevy::image::ImageSampler::nearest();
        })
        .load(path);
    world.with_world_mut(|world| {
        let Some(entity) = find_owned_entity(world, &owner, &id) else {
            return false;
        };
        world.entity_mut(entity).insert(Sprite {
            image,
            custom_size: Some(Vec2::new(width, height)),
            ..default()
        });
        true
    })
}

/// Shift a sprite's drawing origin without moving its authoritative Transform.
fn scene_set_sprite_offset(
    context: FunctionCallContext,
    id: String,
    x: f32,
    y: f32,
) -> Result<bool, InteropError> {
    if !x.is_finite() || !y.is_finite() {
        return Ok(false);
    }
    let (world, owner) = current_script(&context)?;
    world.with_world_mut(|world| {
        let Some(entity) = find_owned_entity(world, &owner, &id) else {
            return false;
        };
        let Some(size) = world
            .get::<Sprite>(entity)
            .and_then(|sprite| sprite.custom_size)
        else {
            return false;
        };
        if !size.is_finite() || size.x <= 0.0 || size.y <= 0.0 {
            return false;
        }
        let anchor = Vec2::new(-x, -y) / size;
        if !anchor.is_finite() {
            return false;
        }
        set_component_if_neq(world, entity, Anchor(anchor));
        true
    })
}

fn scene_set_model(
    context: FunctionCallContext,
    id: String,
    path: String,
) -> Result<bool, InteropError> {
    if !valid_asset_path(&path) || !path.to_ascii_lowercase().ends_with(".glb") {
        return Ok(false);
    }
    let (world, owner) = current_script(&context)?;
    let asset_server = world
        .with_world(|raw_world| raw_world.get_resource::<AssetServer>().cloned())?
        .ok_or_else(|| InteropError::invariant("scene model API requires Bevy AssetPlugin"))?;
    let scene = asset_server.load(GltfAssetLabel::Scene(0).from_asset(path));
    world.with_world_mut(|world| {
        let Some(entity) = find_owned_entity(world, &owner, &id) else {
            return false;
        };
        world
            .entity_mut(entity)
            .remove::<Sprite>()
            .insert(WorldAssetRoot(scene));
        true
    })
}

fn scene_models_state(
    context: FunctionCallContext,
    ids: Vec<String>,
) -> Result<String, InteropError> {
    let (world, owner) = current_script(&context)?;
    world.with_world_mut(|world| {
        let mut ready = true;
        for id in ids {
            let Some(entity) = find_owned_entity(world, &owner, &id) else {
                return "failed".into();
            };
            let Some(root) = world.get::<WorldAssetRoot>(entity) else {
                return "failed".into();
            };
            let Some(assets) = world.get_resource::<AssetServer>() else {
                return "failed".into();
            };
            match assets.get_load_states(root.id()) {
                Some((LoadState::Failed(_), ..))
                | Some((_, _, RecursiveDependencyLoadState::Failed(_))) => return "failed".into(),
                Some((LoadState::Loaded, _, RecursiveDependencyLoadState::Loaded)) => {
                    ready &= world
                        .get::<WorldInstance>(entity)
                        .zip(world.get_resource::<WorldInstanceSpawner>())
                        .is_some_and(|(instance, spawner)| spawner.instance_is_ready(**instance));
                }
                _ => ready = false,
            }
        }
        if ready { "ready" } else { "loading" }.into()
    })
}

fn scene_render_ready_frame(context: FunctionCallContext) -> Result<u32, InteropError> {
    context.world()?.with_world(|world| {
        world
            .get_resource::<RenderReadyFrame>()
            .map_or(0, |frame| frame.0.load(Ordering::Relaxed))
    })
}

#[allow(clippy::too_many_arguments)]
fn scene_set_transform_3d(
    context: FunctionCallContext,
    id: String,
    x: f32,
    y: f32,
    z: f32,
    rotation_x: f32,
    rotation_y: f32,
    rotation_z: f32,
    scale: f32,
) -> Result<bool, InteropError> {
    if !scale.is_finite() || scale <= 0.0 {
        return Ok(false);
    }
    let values = [x, y, z, rotation_x, rotation_y, rotation_z];
    if values.iter().any(|value| !value.is_finite()) {
        return Ok(false);
    }
    let (world, owner) = current_script(&context)?;
    world.with_world_mut(|world| {
        let Some(entity) = find_owned_entity(world, &owner, &id) else {
            return false;
        };
        set_component_if_neq(
            world,
            entity,
            Transform {
                translation: Vec3::new(x, y, z),
                rotation: Quat::from_euler(EulerRot::XYZ, rotation_x, rotation_y, rotation_z),
                scale: Vec3::splat(scale),
            },
        );
        true
    })
}

fn scene_play_animation(
    context: FunctionCallContext,
    id: String,
    path: String,
    repeat: bool,
) -> Result<bool, InteropError> {
    if !valid_asset_path(&path) || !path.to_ascii_lowercase().ends_with(".glb") {
        return Ok(false);
    }
    let (world, owner) = current_script(&context)?;
    let asset_server = world
        .with_world(|raw_world| raw_world.get_resource::<AssetServer>().cloned())?
        .ok_or_else(|| InteropError::invariant("scene animation API requires Bevy AssetPlugin"))?;
    let clip = asset_server.load(GltfAssetLabel::Animation(0).from_asset(path));
    world.with_world_mut(|world| {
        let Some(entity) = find_owned_entity(world, &owner, &id) else {
            return false;
        };
        let Some(mut graphs) = world.get_resource_mut::<Assets<AnimationGraph>>() else {
            return false;
        };
        let (graph, node) = AnimationGraph::from_clip(clip);
        let graph = graphs.add(graph);
        world.entity_mut(entity).insert(PendingScriptAnimation {
            graph,
            node,
            repeat,
        });
        true
    })
}

fn scene_set_3d_enabled(context: FunctionCallContext, enabled: bool) -> Result<bool, InteropError> {
    context.world()?.with_world_mut(|world| {
        let mut query = world.query_filtered::<(Entity, &mut Camera), With<Camera3d>>();
        let Some((camera_3d, mut camera)) = query.iter_mut(world).next() else {
            return false;
        };
        camera.is_active = enabled;
        // Bevy's automatic UI camera selection considers order even when a
        // camera is inactive. Keep retained UI on the active runtime camera.
        let camera_2d = world
            .query_filtered::<Entity, With<Camera2d>>()
            .iter(world)
            .next();
        world.entity_mut(camera_3d).remove::<IsDefaultUiCamera>();
        if let Some(camera_2d) = camera_2d {
            world.entity_mut(camera_2d).remove::<IsDefaultUiCamera>();
            world
                .entity_mut(if enabled { camera_3d } else { camera_2d })
                .insert(IsDefaultUiCamera);
        } else if enabled {
            world.entity_mut(camera_3d).insert(IsDefaultUiCamera);
        }
        true
    })
}

fn scene_set_camera_2d(
    context: FunctionCallContext,
    x: f32,
    y: f32,
    viewport_height: f32,
) -> Result<bool, InteropError> {
    if ![x, y, viewport_height]
        .iter()
        .all(|value| value.is_finite())
        || viewport_height <= 0.0
    {
        return Ok(false);
    }
    context.world()?.with_world_mut(|world| {
        let mut query = world.query_filtered::<(&mut Transform, &mut Projection), With<Camera2d>>();
        let Some((mut transform, mut projection)) = query.iter_mut(world).next() else {
            return false;
        };
        let Projection::Orthographic(ref mut projection) = *projection else {
            return false;
        };
        transform.translation.x = x;
        transform.translation.y = y;
        projection.scaling_mode = bevy::camera::ScalingMode::FixedVertical { viewport_height };
        true
    })
}

fn scene_set_transform(
    context: FunctionCallContext,
    id: String,
    x: f32,
    y: f32,
    z: f32,
) -> Result<bool, InteropError> {
    let (world, owner) = current_script(&context)?;
    world.with_world_mut(|world| {
        let Some(entity) = find_owned_entity(world, &owner, &id) else {
            return false;
        };
        set_component_if_neq(world, entity, Transform::from_xyz(x, y, z));
        true
    })
}

#[allow(clippy::too_many_arguments)]
fn scene_set_text(
    context: FunctionCallContext,
    id: String,
    value: String,
    font_size: f32,
    red: f32,
    green: f32,
    blue: f32,
    alpha: f32,
    anchor: String,
) -> Result<bool, InteropError> {
    let (world, owner) = current_script(&context)?;
    world.with_world_mut(|world| {
        let Some(entity) = find_owned_entity(world, &owner, &id) else {
            return false;
        };
        match world.get_mut::<Text2d>(entity) {
            Some(mut text) => {
                if **text != value {
                    **text = value;
                }
            }
            None => {
                world.entity_mut(entity).insert(Text2d::new(value));
            }
        }
        set_component_if_neq(
            world,
            entity,
            TextFont {
                font_size: FontSize::Px(font_size.max(1.0)),
                ..default()
            },
        );
        set_component_if_neq(
            world,
            entity,
            TextColor(Color::srgba(
                red.clamp(0.0, 1.0),
                green.clamp(0.0, 1.0),
                blue.clamp(0.0, 1.0),
                alpha.clamp(0.0, 1.0),
            )),
        );
        set_component_if_neq(world, entity, text_anchor(&anchor));
        true
    })
}

fn scene_despawn(context: FunctionCallContext, id: String) -> Result<bool, InteropError> {
    let (world, owner) = current_script(&context)?;
    world.with_world_mut(|world| {
        let Some(entity) = find_owned_entity(world, &owner, &id) else {
            return false;
        };
        world.despawn(entity);
        true
    })
}

fn scene_clear(context: FunctionCallContext) -> Result<(), InteropError> {
    let (world, owner) = current_script(&context)?;
    world.with_world_mut(|world| clear_owned_entities(world, &owner))
}

fn scene_transform(
    context: FunctionCallContext,
    id: String,
) -> Result<Option<ReflectReference>, InteropError> {
    let (world, owner) = current_script(&context)?;
    let entity = world.with_world_mut(|raw_world| find_owned_entity(raw_world, &owner, &id))?;
    entity
        .map(|entity| ReflectReference::new_component_ref::<Transform>(entity, world))
        .transpose()
}

fn game_state_set(
    context: FunctionCallContext,
    score: i64,
    lives: i64,
    message: String,
) -> Result<(), InteropError> {
    context.world()?.with_world_mut(|world| {
        let state = ScriptGameState {
            score,
            lives,
            message,
        };
        match world.get_resource_mut::<ScriptGameState>() {
            Some(mut current) => {
                current.set_if_neq(state);
            }
            None => world.insert_resource(state),
        }
    })
}

/// Read the native system preference through one portable BMS function.
fn app_locale() -> String {
    sys_locale::get_locale()
        .filter(|locale| !locale.trim().is_empty())
        .unwrap_or_else(|| "en-US".to_owned())
}

fn app_request_exit(context: FunctionCallContext) -> Result<bool, InteropError> {
    context
        .world()?
        .with_world_mut(crate::runtime::request_runtime_exit)
}

fn window_set_size(
    context: FunctionCallContext,
    width: f32,
    height: f32,
) -> Result<bool, InteropError> {
    if !width.is_finite()
        || !height.is_finite()
        || width < 1.0
        || height < 1.0
        || width > 16_384.0
        || height > 16_384.0
    {
        return Ok(false);
    }

    let world = context.world()?;
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    return world.with_world_mut(|world| {
        let Some(mut window) = world
            .query_filtered::<&mut Window, With<bevy::window::PrimaryWindow>>()
            .iter_mut(world)
            .next()
        else {
            return false;
        };
        window.resolution.set(width, height);
        true
    });

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = world;
        Ok(false)
    }
}

#[cfg(target_os = "android")]
fn native_safe_area_insets(entity: Entity) -> Option<[f32; 4]> {
    use bevy::winit::WINIT_WINDOWS;
    use winit::platform::android::WindowExtAndroid;

    WINIT_WINDOWS.with_borrow(|windows| {
        let window = windows.get_window(entity)?;
        let size = window.inner_size();
        let rect = window.content_rect();
        if size.width == 0 || size.height == 0 || rect.right <= rect.left || rect.bottom <= rect.top
        {
            return None;
        }
        Some([
            rect.left.max(0) as f32,
            rect.top.max(0) as f32,
            (size.width as i32 - rect.right).max(0) as f32,
            (size.height as i32 - rect.bottom).max(0) as f32,
        ])
    })
}

#[cfg(target_os = "ios")]
fn native_safe_area_insets(entity: Entity) -> Option<[f32; 4]> {
    use bevy::winit::WINIT_WINDOWS;

    WINIT_WINDOWS.with_borrow(|windows| {
        let window = windows.get_window(entity)?;
        let outer_size = window.outer_size();
        let outer_position = window.outer_position().ok()?;
        let inner_size = window.inner_size();
        let inner_position = window.inner_position().ok()?;
        if outer_size.width == 0 || outer_size.height == 0 {
            return None;
        }
        let left = (inner_position.x - outer_position.x).max(0) as f32;
        let top = (inner_position.y - outer_position.y).max(0) as f32;
        Some([
            left,
            top,
            (outer_size.width as f32 - left - inner_size.width as f32).max(0.0),
            (outer_size.height as f32 - top - inner_size.height as f32).max(0.0),
        ])
    })
}

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
fn native_safe_area_insets(_entity: Entity) -> Option<[f32; 4]> {
    Some([0.0; 4])
}

fn window_safe_area(context: FunctionCallContext) -> Result<ScriptValue, InteropError> {
    context.world()?.with_world(|world| {
        let Some((entity, window)) = world.iter_entities().find_map(|entity| {
            entity.get::<bevy::window::PrimaryWindow>()?;
            Some((entity.id(), entity.get::<Window>()?))
        }) else {
            return safe_area_value(600.0, crate::GAME_VIEWPORT_HEIGHT, [0.0; 4]);
        };
        let viewport_height = crate::GAME_VIEWPORT_HEIGHT;
        let viewport_width = if window.height() > 0.0 {
            window.width() / window.height() * viewport_height
        } else {
            600.0
        };
        let physical_height = window.physical_height().max(1) as f32;
        let world_per_pixel = viewport_height / physical_height;
        let insets = native_safe_area_insets(entity)
            .unwrap_or([0.0; 4])
            .map(|value| value * world_per_pixel);
        safe_area_value(viewport_width, viewport_height, insets)
    })
}

fn safe_area_value(viewport_width: f32, viewport_height: f32, insets: [f32; 4]) -> ScriptValue {
    let [left_inset, top_inset, right_inset, bottom_inset] = insets;
    let left = -viewport_width * 0.5 + left_inset;
    let right = viewport_width * 0.5 - right_inset;
    let bottom = -viewport_height * 0.5 + bottom_inset;
    let top = viewport_height * 0.5 - top_inset;
    let mut value = bevy::platform::collections::HashMap::default();
    for (key, number) in [
        ("left", left),
        ("right", right),
        ("bottom", bottom),
        ("top", top),
        ("width", (right - left).max(0.0)),
        ("height", (top - bottom).max(0.0)),
        ("leftInset", left_inset),
        ("rightInset", right_inset),
        ("bottomInset", bottom_inset),
        ("topInset", top_inset),
    ] {
        value.insert(key.into(), ScriptValue::Float(f64::from(number)));
    }
    ScriptValue::Map(value)
}

fn clear_owned_entities(world: &mut World, owner: &ScriptAttachment) {
    let mut query = world.query_filtered::<(Entity, &ScriptOwnedBy), Without<audio::ScriptAudio>>();
    let entities = query
        .iter(world)
        .filter(|(_, candidate)| candidate.0 == *owner)
        .map(|(entity, _)| entity)
        .collect::<Vec<_>>();
    for entity in entities {
        // Despawning an owned parent can already remove owned UI descendants.
        let _ = world.try_despawn(entity);
    }
}

fn clear_detached_script_entities(
    mut detached: MessageReader<ScriptDetachedEvent>,
    mut commands: Commands,
    owned: Query<(Entity, &ScriptOwnedBy)>,
) {
    for event in detached.read() {
        for (entity, owner) in &owned {
            if owner.0 == event.0 {
                commands.entity(entity).try_despawn();
            }
        }
    }
}

fn bind_pending_script_animations(
    mut commands: Commands,
    pending: Query<(Entity, &PendingScriptAnimation)>,
    children: Query<&Children>,
    mut players: Query<&mut AnimationPlayer>,
) {
    for (root, animation) in &pending {
        let Some(player_entity) = children
            .iter_descendants(root)
            .find(|entity| players.contains(*entity))
        else {
            continue;
        };
        let Ok(mut player) = players.get_mut(player_entity) else {
            continue;
        };
        let active = player.play(animation.node);
        if animation.repeat {
            active.repeat();
        }
        commands
            .entity(player_entity)
            .insert(AnimationGraphHandle(animation.graph.clone()));
        commands.entity(root).remove::<PendingScriptAnimation>();
    }
}

/// Registers Runeweave's reflected game types and BMS functions.
pub(crate) struct RuneweaveScriptApiPlugin;

impl Plugin for RuneweaveScriptApiPlugin {
    fn build(&self, app: &mut App) {
        let render_ready = RenderReadyFrame::default();
        if let Some(renderer) = app.get_sub_app_mut(RenderApp) {
            renderer.insert_resource(render_ready.clone()).add_systems(
                Render,
                publish_render_ready_frame.after(RenderSystems::Render),
            );
        }
        app.insert_resource(render_ready);
        app.register_type::<ScriptEntityId>()
            .register_type::<audio::ScriptAudio>()
            .register_type::<ScriptActor>()
            .register_type::<ScriptUiNode>()
            .register_type::<Transform>()
            .register_type::<Sprite>()
            .register_type::<Anchor>()
            .register_type::<Text2d>()
            .register_type::<TextFont>()
            .register_type::<TextColor>()
            .register_type::<Node>()
            .register_type::<Text>()
            .register_type::<ImageNode>()
            .register_type::<Button>()
            .register_type::<WorldAssetRoot>()
            .register_type::<ScriptGameState>()
            .init_resource::<ScriptNetwork>()
            .init_resource::<ScriptGameState>()
            .init_resource::<ScriptStorage>()
            .init_resource::<packs::ScriptPacks>()
            .add_systems(
                Update,
                (
                    clear_detached_script_entities,
                    clear_detached_storage_bindings,
                    packs::clear_detached_packs,
                    bind_pending_script_animations,
                    environment::exclude_unlit_and_transparent_shadow_casters,
                ),
            );

        let network = app.world().resource::<ScriptNetwork>().clone();
        NamespaceBuilder::<GlobalNamespace>::new_unregistered(app.world_mut())
            .register("scene_spawn", scene_spawn)
            .register("audio_play", audio_play)
            .register("audio_update", audio_update)
            .register("audio_stop", audio_stop)
            .register("audio_state", audio_state)
            .register("audio_clear", audio_clear)
            .register("storage_read", storage_read)
            .register("storage_write", storage_write)
            .register("storage_remove", storage_remove)
            .register("asset_pack_request", packs::asset_pack_request)
            .register("asset_pack_poll", packs::asset_pack_poll)
            .register("scene_actor_set", scene_actor_set)
            .register("scene_actor", scene_actor)
            .register("scene_actor_ids", scene_actor_ids)
            .register("scene_set_sprite", scene_set_sprite)
            .register("scene_set_sprite_offset", scene_set_sprite_offset)
            .register("scene_set_model", scene_set_model)
            .register("scene_models_state", scene_models_state)
            .register("scene_render_ready_frame", scene_render_ready_frame)
            .register("scene_set_transform_3d", scene_set_transform_3d)
            .register("scene_play_animation", scene_play_animation)
            .register("scene_set_3d_enabled", scene_set_3d_enabled)
            .register("scene_set_camera_2d", scene_set_camera_2d)
            .register("scene_set_camera_3d", scene_set_camera_3d)
            .register("scene_set_environment", scene_set_environment)
            .register("scene_set_transform", scene_set_transform)
            .register("scene_set_text", scene_set_text)
            .register("scene_despawn", scene_despawn)
            .register("scene_clear", scene_clear)
            .register("scene_transform", scene_transform)
            .register("ui_spawn", ui_spawn)
            .register("ui_set_style", ui_set_style)
            .register("ui_set_text", ui_set_text)
            .register("ui_set_image", ui_set_image)
            .register("ui_set_font", ui_set_font)
            .register("ui_button_just_pressed", ui_button_just_pressed)
            .register("ui_button_hovered", ui_button_hovered)
            .register("ui_despawn", ui_despawn)
            .register("ui_clear", ui_clear)
            .register("game_state_set", game_state_set)
            .register("app_request_exit", app_request_exit)
            .register("app_locale", app_locale)
            .register("app_platform", || std::env::consts::OS.to_owned())
            .register("window_set_size", window_set_size)
            .register("window_safe_area", window_safe_area)
            .register("window_metrics", window_metrics)
            .register("input_key_pressed", input_key_pressed)
            .register("input_key_just_pressed", input_key_just_pressed)
            .register("input_key_just_released", input_key_just_released)
            .register("input_primary_touch", input_primary_touch)
            .register("input_touches", input_touches)
            .register("input_primary_pointer", input_primary_pointer)
            .register("http_get", {
                let network = network.clone();
                move |url: String| network.get(url)
            })
            .register("http_post", {
                let network = network.clone();
                move |url: String, body: String, content_type: String| {
                    network.post(url, body, content_type)
                }
            })
            .register("http_poll", move |id: u32| network.poll(id));
    }
}

#[cfg(test)]
mod tests {
    use bevy::app::{App, TaskPoolPlugin};
    use bevy::asset::Handle;
    use bevy::asset::{AssetApp, AssetPlugin};
    use bevy::ecs::message::Messages;
    use bevy::image::Image;
    #[cfg(any(feature = "js", feature = "typescript"))]
    use bevy::input::mouse::MouseButton;
    #[cfg(feature = "lua")]
    use bevy::input::touch::{TouchInput, TouchPhase, touch_screen_input_system};
    use bevy::window::{PrimaryWindow, WindowResolution};
    use bevy_mod_scripting::{
        asset::{Language, ScriptAsset},
        bindings::{
            AppScriptFunctionRegistry, CoreScriptGlobalsPlugin, CurrentScriptAttachment,
            ScriptValue,
        },
        core::{BMSScriptingInfrastructurePlugin, event::CallbackLabel},
    };

    use super::*;

    #[test]
    fn cached_entity_query_tracks_archetypes_despawns_and_script_ownership() {
        let mut world = World::new();
        let owner = ScriptAttachment::StaticScript(Handle::<ScriptAsset>::default());
        let other = ScriptAttachment::EntityScript(world.spawn_empty().id(), Handle::default());
        assert_eq!(find_owned_entity(&mut world, &owner, "car"), None);
        let foreign = world
            .spawn((ScriptOwnedBy(other.clone()), ScriptEntityId("car".into())))
            .id();
        let car = world
            .spawn((
                ScriptOwnedBy(owner.clone()),
                ScriptEntityId("car".into()),
                Transform::default(),
            ))
            .id();
        assert_eq!(find_owned_entity(&mut world, &owner, "car"), Some(car));
        assert_eq!(find_owned_entity(&mut world, &other, "car"), Some(foreign));
        world.entity_mut(car).insert(Visibility::Visible);
        assert_eq!(find_owned_entity(&mut world, &owner, "car"), Some(car));
        world.despawn(car);
        assert_eq!(find_owned_entity(&mut world, &owner, "car"), None);
        let respawned = world
            .spawn((ScriptOwnedBy(owner.clone()), ScriptEntityId("car".into())))
            .id();
        assert_eq!(
            find_owned_entity(&mut world, &owner, "car"),
            Some(respawned)
        );
    }

    #[test]
    fn scene_api_mutates_real_bevy_components() -> Result<(), InteropError> {
        let mut world = World::new();
        world.init_resource::<AppScriptFunctionRegistry>();
        world.init_resource::<AppTypeRegistry>();
        world
            .resource::<AppTypeRegistry>()
            .write()
            .register::<Transform>();
        let attachment = ScriptAttachment::StaticScript(Handle::<ScriptAsset>::default());
        let cache =
            WorldGuard::setup_cache(&world, CurrentScriptAttachment(Some(attachment.clone())));

        WorldGuard::with_static_guard(&mut world, cache, |_guard| {
            let context = FunctionCallContext::new(Language::Unknown);
            assert!(scene_spawn(
                context.clone(),
                "player".to_owned(),
                1.0,
                2.0,
                3.0
            )?);
            assert!(scene_set_transform(
                context.clone(),
                "player".to_owned(),
                4.0,
                5.0,
                6.0,
            )?);
            assert!(scene_set_transform_3d(
                context.clone(),
                "player".to_owned(),
                7.0,
                8.0,
                9.0,
                0.1,
                0.2,
                0.3,
                1.5,
            )?);
            assert!(!scene_set_transform_3d(
                context.clone(),
                "player".to_owned(),
                0.0,
                0.0,
                0.0,
                0.0,
                0.0,
                0.0,
                0.0,
            )?);
            assert!(!scene_set_model(
                context.clone(),
                "player".to_owned(),
                "sprites/player.png".to_owned(),
            )?);
            assert!(!scene_play_animation(
                context.clone(),
                "player".to_owned(),
                "../walk.glb".to_owned(),
                true,
            )?);
            assert!(scene_transform(context, "player".to_owned())?.is_some());
            Ok::<(), InteropError>(())
        })?;

        let mut query = world.query::<(&ScriptOwnedBy, &ScriptEntityId, &Transform)>();
        let (owner, id, transform) = query.single(&world).map_err(|error| {
            InteropError::string(format!("expected one reflected scene entity: {error}"))
        })?;
        assert_eq!(owner.0, attachment);
        assert_eq!(id.0, "player");
        assert_eq!(transform.translation, Vec3::new(7.0, 8.0, 9.0));
        assert_eq!(transform.scale, Vec3::splat(1.5));
        Ok(())
    }

    #[test]
    fn sprite_offset_preserves_world_position_and_rejects_invalid_offsets()
    -> Result<(), InteropError> {
        let mut world = World::new();
        world.init_resource::<AppScriptFunctionRegistry>();
        world.init_resource::<AppTypeRegistry>();
        let attachment = ScriptAttachment::StaticScript(Handle::<ScriptAsset>::default());
        let position = Transform::from_xyz(16.0, -40.0, 2.0);
        let entity = world
            .spawn((
                ScriptOwnedBy(attachment.clone()),
                ScriptEntityId("actor".to_owned()),
                position,
                Sprite {
                    custom_size: Some(Vec2::new(20.0, 10.0)),
                    ..default()
                },
            ))
            .id();
        let cache = WorldGuard::setup_cache(&world, CurrentScriptAttachment(Some(attachment)));
        WorldGuard::with_static_guard(&mut world, cache, |_guard| {
            let context = FunctionCallContext::new(Language::Unknown);
            assert!(scene_set_sprite_offset(
                context.clone(),
                "actor".to_owned(),
                3.0,
                -2.0
            )?);
            let (anchor, actual) = context.world()?.with_world(|world| {
                (
                    *world.get::<Anchor>(entity).unwrap(),
                    *world.get::<Transform>(entity).unwrap(),
                )
            })?;
            assert_eq!(anchor, Anchor(Vec2::new(-0.15, 0.2)));
            assert_eq!(actual, position);
            assert!(!scene_set_sprite_offset(
                context.clone(),
                "actor".to_owned(),
                f32::NAN,
                0.0
            )?);
            assert!(!scene_set_sprite_offset(
                context.clone(),
                "missing".to_owned(),
                0.0,
                0.0
            )?);
            assert!(scene_set_sprite_offset(
                context,
                "actor".to_owned(),
                0.0,
                0.0
            )?);
            Ok::<(), InteropError>(())
        })?;
        assert_eq!(*world.get::<Anchor>(entity).unwrap(), Anchor::CENTER);
        assert_eq!(*world.get::<Transform>(entity).unwrap(), position);
        Ok(())
    }

    #[test]
    fn unchanged_scene_writes_do_not_trigger_change_detection() -> Result<(), InteropError> {
        let mut world = World::new();
        world.init_resource::<AppScriptFunctionRegistry>();
        world.init_resource::<AppTypeRegistry>();
        world.init_resource::<ScriptGameState>();
        let attachment = ScriptAttachment::StaticScript(Handle::<ScriptAsset>::default());
        let cache =
            WorldGuard::setup_cache(&world, CurrentScriptAttachment(Some(attachment.clone())));

        WorldGuard::with_static_guard(&mut world, cache, |guard| {
            let context = FunctionCallContext::new(Language::Unknown);
            let write_frame = |context: &FunctionCallContext, x: f32, text: &str| {
                scene_set_transform(context.clone(), "hud".to_owned(), x, 2.0, 3.0)?;
                scene_set_text(
                    context.clone(),
                    "hud".to_owned(),
                    text.to_owned(),
                    24.0,
                    1.0,
                    1.0,
                    1.0,
                    1.0,
                    "top_left".to_owned(),
                )?;
                game_state_set(context.clone(), 10, 3, text.to_owned())
            };
            let changed = |guard: &WorldGuard| {
                guard.with_world_mut(|world| {
                    let entity = find_owned_entity(world, &attachment, "hud")
                        .expect("hud entity must exist");
                    let entity = world.entity(entity);
                    [
                        entity
                            .get_ref::<Transform>()
                            .is_some_and(|c| c.is_changed()),
                        entity.get_ref::<Text2d>().is_some_and(|c| c.is_changed()),
                        entity.get_ref::<TextFont>().is_some_and(|c| c.is_changed()),
                        entity
                            .get_ref::<TextColor>()
                            .is_some_and(|c| c.is_changed()),
                        entity.get_ref::<Anchor>().is_some_and(|c| c.is_changed()),
                        world.resource_ref::<ScriptGameState>().is_changed(),
                    ]
                })
            };

            assert!(scene_spawn(
                context.clone(),
                "hud".to_owned(),
                1.0,
                2.0,
                3.0
            )?);
            write_frame(&context, 1.0, "SCORE 10")?;
            guard.with_world_mut(World::clear_trackers)?;

            write_frame(&context, 1.0, "SCORE 10")?;
            assert_eq!(changed(&guard)?, [false; 6]);

            write_frame(&context, 4.0, "SCORE 20")?;
            assert_eq!(changed(&guard)?, [true, true, false, false, false, true]);
            Ok::<(), InteropError>(())
        })
    }

    #[test]
    fn scene_3d_camera_api_toggles_the_runtime_camera() -> Result<(), InteropError> {
        let mut world = World::new();
        world.init_resource::<AppScriptFunctionRegistry>();
        world.init_resource::<AppTypeRegistry>();
        world.spawn((Camera3d::default(), Camera::default()));
        let cache = WorldGuard::setup_cache(&world, CurrentScriptAttachment::default());

        WorldGuard::with_static_guard(&mut world, cache, |_guard| {
            assert!(scene_set_3d_enabled(
                FunctionCallContext::new(Language::Unknown),
                false,
            )?);
            Ok::<(), InteropError>(())
        })?;

        let camera = world
            .query_filtered::<&Camera, With<Camera3d>>()
            .single(&world)
            .map_err(|error| InteropError::string(format!("expected one 3D camera: {error}")))?;
        assert!(!camera.is_active);
        Ok(())
    }

    #[test]
    fn scene_camera_toggle_keeps_ui_on_the_active_camera() -> Result<(), InteropError> {
        let mut world = World::new();
        world.init_resource::<AppScriptFunctionRegistry>();
        world.init_resource::<AppTypeRegistry>();
        let camera_2d = world.spawn((Camera2d, IsDefaultUiCamera)).id();
        let camera_3d = world
            .spawn((
                Camera3d::default(),
                Camera {
                    order: 1,
                    ..default()
                },
            ))
            .id();
        for enabled in [false, true, false, true, false] {
            let cache = WorldGuard::setup_cache(&world, CurrentScriptAttachment::default());
            WorldGuard::with_static_guard(&mut world, cache, |_guard| {
                assert!(scene_set_3d_enabled(
                    FunctionCallContext::new(Language::Unknown),
                    enabled
                )?);
                Ok::<(), InteropError>(())
            })?;
            let selected = world
                .run_system_cached(|camera: bevy::ui::DefaultUiCamera| camera.get())
                .unwrap();
            assert_eq!(selected, Some(if enabled { camera_3d } else { camera_2d }));
            assert!(world.get::<Camera>(selected.unwrap()).unwrap().is_active);
            assert_eq!(
                world
                    .query_filtered::<Entity, With<IsDefaultUiCamera>>()
                    .iter(&world)
                    .count(),
                1
            );
        }
        Ok(())
    }

    #[test]
    fn app_exit_api_writes_the_portable_bevy_exit_message() -> Result<(), InteropError> {
        let mut world = World::new();
        world.init_resource::<AppScriptFunctionRegistry>();
        world.init_resource::<AppTypeRegistry>();
        world.init_resource::<Messages<AppExit>>();
        let cache = WorldGuard::setup_cache(&world, CurrentScriptAttachment::default());

        WorldGuard::with_static_guard(&mut world, cache, |_guard| {
            assert!(app_request_exit(FunctionCallContext::new(
                Language::Unknown
            ))?);
            Ok::<(), InteropError>(())
        })?;

        let exits = world
            .resource_mut::<Messages<AppExit>>()
            .drain()
            .collect::<Vec<_>>();
        assert_eq!(exits, vec![AppExit::Success]);
        Ok(())
    }

    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    #[test]
    fn desktop_window_size_api_updates_the_primary_window() -> Result<(), InteropError> {
        let mut world = World::new();
        world.init_resource::<AppScriptFunctionRegistry>();
        world.init_resource::<AppTypeRegistry>();
        world.spawn((
            Window {
                resolution: WindowResolution::new(600, 800),
                ..default()
            },
            PrimaryWindow,
        ));
        let cache = WorldGuard::setup_cache(&world, CurrentScriptAttachment::default());

        WorldGuard::with_static_guard(&mut world, cache, |_guard| {
            assert!(window_set_size(
                FunctionCallContext::new(Language::Unknown),
                960.0,
                540.0,
            )?);
            let ScriptValue::Map(area) =
                window_safe_area(FunctionCallContext::new(Language::Unknown))?
            else {
                panic!("window safe area must be returned as a map");
            };
            assert_eq!(area.get("top"), Some(&ScriptValue::Float(400.0)));
            assert_eq!(area.get("bottom"), Some(&ScriptValue::Float(-400.0)));
            assert_eq!(area.get("topInset"), Some(&ScriptValue::Float(0.0)));
            assert_eq!(area.get("bottomInset"), Some(&ScriptValue::Float(0.0)));
            Ok::<(), InteropError>(())
        })?;

        let window = world
            .query_filtered::<&Window, With<PrimaryWindow>>()
            .single(&world)
            .expect("one primary window must exist");
        assert_eq!((window.width(), window.height()), (960.0, 540.0));
        Ok(())
    }

    #[test]
    fn safe_area_insets_map_to_centered_virtual_coordinates() {
        let ScriptValue::Map(area) = safe_area_value(600.0, 800.0, [10.0, 60.0, 20.0, 40.0]) else {
            panic!("window safe area must be returned as a map");
        };
        assert_eq!(area.get("left"), Some(&ScriptValue::Float(-290.0)));
        assert_eq!(area.get("right"), Some(&ScriptValue::Float(280.0)));
        assert_eq!(area.get("bottom"), Some(&ScriptValue::Float(-360.0)));
        assert_eq!(area.get("top"), Some(&ScriptValue::Float(340.0)));
        assert_eq!(area.get("width"), Some(&ScriptValue::Float(570.0)));
        assert_eq!(area.get("height"), Some(&ScriptValue::Float(700.0)));
    }

    #[cfg(feature = "lua")]
    fn install_settings_touch(world: &mut World) -> Result<(), InteropError> {
        world.init_resource::<Messages<TouchInput>>();
        world.init_resource::<Touches>();
        let window = world
            .spawn((
                Window {
                    resolution: WindowResolution::new(600, 800),
                    ..default()
                },
                PrimaryWindow,
            ))
            .id();
        world.write_message(TouchInput {
            phase: TouchPhase::Started,
            position: Vec2::new(190.0, 20.0),
            window,
            force: None,
            id: 1,
        });
        world
            .run_system_cached(touch_screen_input_system)
            .map_err(|error| InteropError::string(error.to_string()))?;
        Ok(())
    }

    #[cfg(any(feature = "js", feature = "typescript"))]
    fn install_settings_mouse(world: &mut World) {
        let mut window = Window {
            resolution: WindowResolution::new(600, 800),
            ..default()
        };
        window.set_cursor_position(Some(Vec2::new(190.0, 20.0)));
        world.spawn((window, PrimaryWindow));
        let mut buttons = ButtonInput::default();
        buttons.press(MouseButton::Left);
        world.insert_resource(buttons);
    }

    fn assert_loaded_settings_scene(world: &mut World) {
        let mut query = world.query::<(&ScriptEntityId, &Transform)>();
        let ids = query
            .iter(world)
            .map(|(id, _)| id.0.as_str())
            .collect::<std::collections::BTreeSet<_>>();
        assert_eq!(
            ids,
            [
                "background",
                "hud",
                "player",
                "settings_exit",
                "settings_icon",
                "settings_panel",
                "settings_restart",
                "settings_title",
            ]
            .into_iter()
            .collect()
        );
        assert_eq!(world.query::<&Sprite>().iter(world).count(), 4);
        assert_eq!(world.query::<&Text2d>().iter(world).count(), 4);
        assert_eq!(world.resource::<ScriptGameState>().lives, 3);
        assert_eq!(world.resource::<ScriptGameState>().message, "PAUSED");

        let mut query = world.query::<(&ScriptEntityId, &Transform, Option<&Sprite>)>();
        let (_, icon_transform, icon_sprite) = query
            .iter(world)
            .find(|(id, _, _)| id.0 == "settings_icon")
            .expect("settings icon must exist");
        assert_eq!(icon_transform.translation.x, 156.0);
        assert_eq!(
            icon_sprite.and_then(|sprite| sprite.custom_size),
            Some(Vec2::splat(64.0))
        );
        let (_, _, panel_sprite) = query
            .iter(world)
            .find(|(id, _, _)| id.0 == "settings_panel")
            .expect("settings panel must exist");
        let panel_size = panel_sprite
            .and_then(|sprite| sprite.custom_size)
            .expect("settings panel must have a responsive size");
        assert_eq!(panel_size.x, 376.0);
        assert!((panel_size.y - 273.454_56).abs() < 0.001);
    }

    #[cfg(any(feature = "js", feature = "typescript"))]
    #[test]
    fn quickjs_shooter_uses_bms_registry_and_real_components() -> Result<(), InteropError> {
        use bevy_mod_scripting::quickjs::{
            QuickJsScriptingPlugin, quickjs_context_load, quickjs_handler,
        };

        let mut app = App::new();
        app.add_plugins((
            TaskPoolPlugin::default(),
            AssetPlugin::default(),
            CoreScriptGlobalsPlugin::default(),
            BMSScriptingInfrastructurePlugin::default(),
            QuickJsScriptingPlugin::default(),
            RuneweaveScriptApiPlugin,
        ))
        .init_asset::<Image>();
        app.finish();
        install_settings_mouse(app.world_mut());
        let world_id = app.world().id();
        let attachment = ScriptAttachment::StaticScript(Handle::default());
        let cache = WorldGuard::setup_cache(
            app.world(),
            CurrentScriptAttachment(Some(attachment.clone())),
        );
        WorldGuard::with_static_guard(app.world_mut(), cache, |_guard| {
            #[cfg(feature = "js")]
            let source = include_bytes!("../../projects/js/modules/shooter/game/assets/shooter.js")
                .as_slice();
            #[cfg(feature = "typescript")]
            let source = include_bytes!("../../projects/ts/modules/shooter/game/assets/shooter.js")
                .as_slice();
            let source = [
                source,
                b"\nif (scene_models_state(['missing']) !== 'failed' || scene_render_ready_frame() !== 0) throw Error('Unexpected model readiness');",
            ]
            .concat();
            let mut context = quickjs_context_load(&attachment, &source, world_id)?;
            quickjs_handler(
                Vec::new(),
                &attachment,
                &CallbackLabel::from("on_script_loaded"),
                &mut context,
                world_id,
            )?;
            #[cfg(feature = "typescript")]
            {
                let size = FunctionCallContext::new(Language::Unknown)
                    .world()?
                    .with_world(|world| {
                        world.iter_entities().find_map(|entity| {
                            entity.get::<PrimaryWindow>()?;
                            let window = entity.get::<Window>()?;
                            Some((window.width(), window.height()))
                        })
                    })?;
                assert_eq!(size, Some((540.0, 960.0)));
            }
            assert!(window_set_size(
                FunctionCallContext::new(Language::Unknown),
                200.0,
                400.0,
            )?);
            quickjs_handler(
                vec![ScriptValue::Float(1.0 / 60.0)],
                &attachment,
                &CallbackLabel::from("on_update"),
                &mut context,
                world_id,
            )?;
            Ok::<(), InteropError>(())
        })?;
        assert_loaded_settings_scene(app.world_mut());
        Ok(())
    }

    #[cfg(feature = "lua")]
    #[test]
    fn lua_shooter_uses_bms_registry_and_real_components() -> Result<(), InteropError> {
        use bevy_mod_scripting::lua::{LuaScriptingPlugin, lua_context_load, lua_handler};

        let mut app = App::new();
        app.add_plugins((
            TaskPoolPlugin::default(),
            AssetPlugin::default(),
            CoreScriptGlobalsPlugin::default(),
            BMSScriptingInfrastructurePlugin::default(),
            LuaScriptingPlugin::default(),
            RuneweaveScriptApiPlugin,
        ))
        .init_asset::<Image>();
        app.finish();
        install_settings_touch(app.world_mut())?;
        let world_id = app.world().id();
        let attachment = ScriptAttachment::StaticScript(Handle::default());
        let cache = WorldGuard::setup_cache(
            app.world(),
            CurrentScriptAttachment(Some(attachment.clone())),
        );
        WorldGuard::with_static_guard(app.world_mut(), cache, |_guard| {
            let source = [
                include_bytes!("../../projects/lua/modules/shooter/game/assets/shooter.lua")
                    .as_slice(),
                b"\nassert(scene_models_state({'missing'}) == 'failed' and scene_render_ready_frame() == 0)",
            ]
            .concat();
            let mut context = lua_context_load(&attachment, &source, world_id)?;
            lua_handler(
                Vec::new(),
                &attachment,
                &CallbackLabel::from("on_script_loaded"),
                &mut context,
                world_id,
            )?;
            assert!(window_set_size(
                FunctionCallContext::new(Language::Unknown),
                200.0,
                400.0,
            )?);
            lua_handler(
                vec![ScriptValue::Float(1.0 / 60.0)],
                &attachment,
                &CallbackLabel::from("on_update"),
                &mut context,
                world_id,
            )?;
            Ok::<(), InteropError>(())
        })?;
        assert_loaded_settings_scene(app.world_mut());
        Ok(())
    }
}
