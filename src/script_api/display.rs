use bevy::prelude::*;
#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
use bevy_mod_scripting::bindings::WorldExtensions;
use bevy_mod_scripting::bindings::{FunctionCallContext, InteropError};

pub(super) fn set_window(
    context: FunctionCallContext,
    width: f32,
    height: f32,
    fullscreen: Option<bool>,
) -> Result<bool, InteropError> {
    if !(1.0..=16_384.0).contains(&width) || !(1.0..=16_384.0).contains(&height) {
        return Ok(false);
    }
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    return context.world()?.with_world_mut(|world| {
        use bevy::window::{MonitorSelection, PrimaryWindow, WindowMode};

        let Some(mut window) = world
            .query_filtered::<&mut Window, With<PrimaryWindow>>()
            .iter_mut(world)
            .next()
        else {
            return false;
        };
        if let Some(fullscreen) = fullscreen {
            window.mode = if fullscreen {
                WindowMode::BorderlessFullscreen(MonitorSelection::Current)
            } else {
                WindowMode::Windowed
            };
            if fullscreen {
                return true;
            }
        }
        window.resolution.set(width, height);
        true
    });
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = (context, fullscreen);
        Ok(false)
    }
}

pub(super) fn window_set_display(
    context: FunctionCallContext,
    width: f32,
    height: f32,
    fullscreen: bool,
) -> Result<bool, InteropError> {
    set_window(context, width, height, Some(fullscreen))
}

pub(super) fn scene_set_render_scale(
    context: FunctionCallContext,
    percent: u32,
) -> Result<bool, InteropError> {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    return desktop::set_scale(context, percent);
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = (context, percent);
        Ok(false)
    }
}

pub(super) fn scene_set_graphics(
    context: FunctionCallContext,
    lighting: bool,
    fxaa: bool,
    bloom: bool,
) -> Result<bool, InteropError> {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    return desktop::set_graphics(context, lighting, fxaa, bloom);
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = (context, lighting, fxaa, bloom);
        Ok(false)
    }
}

pub(super) fn install(app: &mut App) {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    desktop::install(app);
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    let _ = app;
}

pub(super) fn sync_scaled_scene_visibility(
    world: &mut World,
    camera: Entity,
    enabled: bool,
) -> bool {
    #[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
    return desktop::sync_visibility(world, camera, enabled);
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    {
        let _ = (world, camera, enabled);
        false
    }
}

#[cfg(any(target_os = "windows", target_os = "macos", target_os = "linux"))]
mod desktop {
    use super::*;
    use bevy::{
        anti_alias::fxaa::Fxaa,
        camera::{CameraUpdateSystems, ClearColorConfig, Hdr, RenderTarget},
        post_process::bloom::Bloom,
        render::{
            render_resource::{Extent3d, TextureFormat},
            renderer::RenderDevice,
        },
        ui::FocusPolicy,
        window::{PrimaryWindow, WindowRef},
    };
    use bevy_mod_scripting::{core::event::ScriptDetachedEvent, script::ScriptAttachment};

    #[derive(Component, Clone, Copy)]
    struct CameraGraphicsBaseline {
        msaa: Msaa,
        hdr: bool,
    }

    pub(super) fn set_graphics(
        context: FunctionCallContext,
        lighting: bool,
        fxaa: bool,
        bloom: bool,
    ) -> Result<bool, InteropError> {
        context.world()?.with_world_mut(|world| {
            let Some(camera) = world
                .query_filtered::<Entity, With<Camera3d>>()
                .iter(world)
                .next()
            else {
                return false;
            };
            let mut entity = world.entity_mut(camera);
            let baseline = entity
                .get::<CameraGraphicsBaseline>()
                .copied()
                .unwrap_or_else(|| CameraGraphicsBaseline {
                    msaa: entity.get::<Msaa>().copied().unwrap_or_default(),
                    hdr: entity.contains::<Hdr>(),
                });
            entity.insert((baseline, if fxaa { Msaa::Off } else { baseline.msaa }));
            if fxaa {
                entity.insert(Fxaa::default());
            } else {
                entity.remove::<Fxaa>();
            }
            if bloom {
                entity.insert(Bloom {
                    intensity: 0.1,
                    ..Bloom::NATURAL
                });
            } else {
                entity.remove::<Bloom>();
                if !baseline.hdr {
                    entity.remove::<Hdr>();
                }
            }
            super::super::environment::set_directional_lighting(world, lighting);
            true
        })
    }

    #[derive(Component)]
    struct ScaledScene {
        owner: ScriptAttachment,
        percent: u32,
        presenter: Entity,
        image: Handle<Image>,
        size: UVec2,
        window_target: RenderTarget,
        order: isize,
        clear_color: ClearColorConfig,
    }

    pub(super) fn install(app: &mut App) {
        app.add_systems(Update, reset_detached_scale)
            .add_systems(PostUpdate, resize_target.before(CameraUpdateSystems));
    }

    fn reset_detached_scale(
        mut events: MessageReader<ScriptDetachedEvent>,
        mut scenes: Query<&mut ScaledScene>,
    ) {
        for detached in events.read() {
            for mut scene in &mut scenes {
                if scene.owner == detached.0 {
                    scene.percent = 100;
                }
            }
        }
    }

    fn matches_window(target: &RenderTarget, window: Entity) -> bool {
        match target {
            RenderTarget::Window(WindowRef::Primary) => true,
            RenderTarget::Window(WindowRef::Entity(entity)) => *entity == window,
            _ => false,
        }
    }

    fn size_for(world: &World, size: UVec2, percent: u32) -> UVec2 {
        let limit = world
            .get_resource::<RenderDevice>()
            .map_or(8192, |device| device.limits().max_texture_dimension_2d);
        let base = size.max(UVec2::ONE).as_dvec2();
        // Keep the aspect ratio when the GPU limit or the 8K framebuffer budget applies.
        let scale = (f64::from(percent) / 100.0)
            .min(f64::from(limit) / base.max_element())
            .min((33_177_600.0 / (base.x * base.y)).sqrt());
        (base * scale).round().as_uvec2().max(UVec2::ONE)
    }

    pub(super) fn set_scale(
        context: FunctionCallContext,
        percent: u32,
    ) -> Result<bool, InteropError> {
        if !(30..=200).contains(&percent) {
            return Ok(false);
        }
        let (world, owner) = super::super::current_script(&context)?;
        world.with_world_mut(|world| {
            let Some((window_entity, window)) = world
                .query_filtered::<(Entity, &Window), With<PrimaryWindow>>()
                .iter(world)
                .next()
            else {
                return false;
            };
            let size = size_for(world, window.physical_size(), percent);
            let Some(camera_3d) = world
                .query_filtered::<Entity, (With<Camera3d>, With<Camera>, With<RenderTarget>)>()
                .iter(world)
                .next()
            else {
                return false;
            };
            if let Some(mut scene) = world.get_mut::<ScaledScene>(camera_3d) {
                scene.owner = owner;
                scene.percent = percent;
                return true;
            }
            if percent == 100 {
                return true;
            }
            let camera = world.get::<Camera>(camera_3d).unwrap();
            let target = world.get::<RenderTarget>(camera_3d).unwrap();
            if camera.viewport.is_some() || !matches_window(target, window_entity) {
                return false;
            }
            let Some((camera_2d, order)) = world
                .query_filtered::<(Entity, &Camera, &RenderTarget), With<Camera2d>>()
                .iter(world)
                .find_map(|(entity, camera, target)| {
                    matches_window(target, window_entity).then_some((entity, camera.order))
                })
            else {
                return false;
            };
            let camera = world.get::<Camera>(camera_3d).unwrap();
            let active = camera.is_active;
            let (old_order, clear_color) = (camera.order, camera.clear_color);
            let window_target = world.get::<RenderTarget>(camera_3d).unwrap().clone();
            let Some(mut images) = world.get_resource_mut::<Assets<Image>>() else {
                return false;
            };
            let mut image = Image::new_target_texture(1, 1, TextureFormat::Rgba8UnormSrgb, None);
            image.data = None;
            image.texture_descriptor.size = extent(size);
            let image = images.add(image);
            let presenter = world
                .spawn((
                    Node {
                        position_type: PositionType::Absolute,
                        width: Val::Percent(100.0),
                        height: Val::Percent(100.0),
                        ..default()
                    },
                    ImageNode::new(image.clone()),
                    GlobalZIndex(i32::MIN),
                    FocusPolicy::Pass,
                    UiTargetCamera(camera_2d),
                    if active {
                        Visibility::Visible
                    } else {
                        Visibility::Hidden
                    },
                ))
                .id();
            world.entity_mut(camera_3d).insert((
                RenderTarget::Image(image.clone().into()),
                ScaledScene {
                    owner,
                    percent,
                    presenter,
                    image,
                    size,
                    window_target,
                    order: old_order,
                    clear_color,
                },
            ));
            let mut camera = world.get_mut::<Camera>(camera_3d).unwrap();
            camera.order = order.saturating_sub(1);
            camera.clear_color = ClearColorConfig::Default;
            invalidate_camera_size(world, camera_3d);
            super::super::select_scene_ui_camera(world, camera_3d, false);
            true
        })
    }

    fn extent(size: UVec2) -> Extent3d {
        Extent3d {
            width: size.x,
            height: size.y,
            depth_or_array_layers: 1,
        }
    }

    fn resize_target(world: &mut World) {
        let Some((camera, scene)) = world.query::<(Entity, &ScaledScene)>().iter(world).next()
        else {
            return;
        };
        if scene.percent == 100 {
            let mut entity = world.entity_mut(camera);
            let scene = entity.take::<ScaledScene>().unwrap();
            let mut view = entity.get_mut::<Camera>().unwrap();
            let active = view.is_active;
            view.order = scene.order;
            view.clear_color = scene.clear_color;
            entity.insert(scene.window_target);
            let _ = world.try_despawn(scene.presenter);
            invalidate_camera_size(world, camera);
            super::super::select_scene_ui_camera(world, camera, active);
            return;
        }
        let (previous, percent, image) = (scene.size, scene.percent, scene.image.clone());
        let Some(window) = world
            .query_filtered::<&Window, With<PrimaryWindow>>()
            .iter(world)
            .next()
        else {
            return;
        };
        let physical = window.physical_size();
        if physical.x == 0 || physical.y == 0 {
            return;
        }
        let size = size_for(world, physical, percent);
        if size != previous {
            if let Some(mut image) = world.resource_mut::<Assets<Image>>().get_mut(&image) {
                image.texture_descriptor.size = extent(size);
            }
            world.get_mut::<ScaledScene>(camera).unwrap().size = size;
            invalidate_camera_size(world, camera);
        }
    }

    fn invalidate_camera_size(world: &mut World, camera: Entity) {
        if let Some(mut projection) = world.get_mut::<Projection>(camera) {
            projection.set_changed();
        }
    }

    pub(super) fn sync_visibility(world: &mut World, camera: Entity, enabled: bool) -> bool {
        let Some(scene) = world.get::<ScaledScene>(camera) else {
            return false;
        };
        let presenter = scene.presenter;
        if let Some(mut visibility) = world.get_mut::<Visibility>(presenter) {
            visibility.set_if_neq(if enabled {
                Visibility::Visible
            } else {
                Visibility::Hidden
            });
        }
        true
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use bevy::window::{MonitorSelection, WindowMode, WindowResolution};
        use bevy_mod_scripting::{
            asset::{Language, ScriptAsset},
            bindings::{AppScriptFunctionRegistry, CurrentScriptAttachment, WorldGuard},
        };

        #[test]
        fn desktop_display_switches_mode_without_changing_the_fullscreen_monitor_size()
        -> Result<(), InteropError> {
            let mut world = World::new();
            world.init_resource::<AppScriptFunctionRegistry>();
            world.init_resource::<AppTypeRegistry>();
            let window = world
                .spawn((
                    Window {
                        resolution: WindowResolution::new(1280, 720),
                        ..default()
                    },
                    PrimaryWindow,
                ))
                .id();
            let cache = WorldGuard::setup_cache(&world, CurrentScriptAttachment::default());
            WorldGuard::with_static_guard(&mut world, cache, |guard| {
                let context = FunctionCallContext::new(Language::Unknown);
                assert!(window_set_display(context.clone(), 1600.0, 900.0, true)?);
                assert!(!window_set_display(
                    context.clone(),
                    f32::NAN,
                    900.0,
                    false
                )?);
                guard.with_world(|world| {
                    let window = world.get::<Window>(window).unwrap();
                    assert_eq!(
                        window.mode,
                        WindowMode::BorderlessFullscreen(MonitorSelection::Current)
                    );
                    assert_eq!(window.physical_size(), UVec2::new(1280, 720));
                })?;
                assert!(window_set_display(context, 1600.0, 900.0, false)?);
                Ok::<(), InteropError>(())
            })?;
            let window = world.get::<Window>(window).unwrap();
            assert_eq!(window.mode, WindowMode::Windowed);
            assert_eq!(window.physical_size(), UVec2::new(1600, 900));
            Ok(())
        }

        #[test]
        fn desktop_scene_scale_keeps_ui_on_the_window_and_resizes_the_3d_texture()
        -> Result<(), InteropError> {
            let mut world = World::new();
            world.init_resource::<AppScriptFunctionRegistry>();
            world.init_resource::<AppTypeRegistry>();
            world.init_resource::<Assets<Image>>();
            let window = world
                .spawn((
                    Window {
                        resolution: WindowResolution::new(1200, 800),
                        ..default()
                    },
                    PrimaryWindow,
                ))
                .id();
            let ui_camera = world.spawn(Camera2d).id();
            let camera = world
                .spawn((
                    Camera3d::default(),
                    Camera {
                        order: 1,
                        clear_color: ClearColorConfig::None,
                        ..default()
                    },
                ))
                .id();
            let apply = |world: &mut World, scale| {
                let cache = WorldGuard::setup_cache(
                    world,
                    CurrentScriptAttachment(Some(ScriptAttachment::StaticScript(Handle::<
                        ScriptAsset,
                    >::default(
                    )))),
                );
                WorldGuard::with_static_guard(world, cache, |_| {
                    scene_set_render_scale(FunctionCallContext::new(Language::Unknown), scale)
                })
            };
            assert!(!apply(&mut world, 10)?);
            assert!(apply(&mut world, 50)?);
            let scene = world.get::<ScaledScene>(camera).unwrap();
            let image = scene.image.clone();
            let presenter = scene.presenter;
            assert_eq!(
                world
                    .resource::<Assets<Image>>()
                    .get(&image)
                    .unwrap()
                    .size(),
                UVec2::new(600, 400)
            );
            assert!(matches!(
                world.get::<RenderTarget>(camera),
                Some(RenderTarget::Image(_))
            ));
            assert!(world.get::<IsDefaultUiCamera>(ui_camera).is_some());
            assert_eq!(world.get::<UiTargetCamera>(presenter).unwrap().0, ui_camera);
            assert!(sync_visibility(&mut world, camera, false));
            assert_eq!(
                world.get::<Visibility>(presenter),
                Some(&Visibility::Hidden)
            );
            world
                .get_mut::<Window>(window)
                .unwrap()
                .resolution
                .set(1600.0, 900.0);
            resize_target(&mut world);
            assert_eq!(
                world
                    .resource::<Assets<Image>>()
                    .get(&image)
                    .unwrap()
                    .size(),
                UVec2::new(800, 450)
            );
            assert!(apply(&mut world, 125)?);
            resize_target(&mut world);
            assert_eq!(
                world
                    .resource::<Assets<Image>>()
                    .get(&image)
                    .unwrap()
                    .size(),
                UVec2::new(2000, 1125)
            );
            assert!(apply(&mut world, 100)?);
            resize_target(&mut world);
            assert!(matches!(
                world.get::<RenderTarget>(camera),
                Some(RenderTarget::Window(_))
            ));
            assert!(world.get::<IsDefaultUiCamera>(camera).is_some());
            assert!(world.get_entity(presenter).is_err());
            Ok(())
        }
    }
}
