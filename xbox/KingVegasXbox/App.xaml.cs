using System;
using Windows.ApplicationModel;
using Windows.ApplicationModel.Activation;
using Windows.UI.Core;
using Windows.UI.ViewManagement;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;

namespace KingVegasXbox
{
    // King Vegas on the Xbox. The whole launcher is the same web page as on the PC
    // (web\index.html, packaged inside this app); MainPage gives it the Xbox's drives
    // and hands games to the emulator apps.
    sealed partial class App : Application
    {
        public App()
        {
            InitializeComponent();
            Resuming += (s, e) => MainPage.Current?.SendEvent("resumed", null);
        }

        protected override void OnLaunched(LaunchActivatedEventArgs e) => Show();

        // An emulator sent us back with launchOnExit=kingvegas:
        protected override void OnActivated(IActivatedEventArgs args)
        {
            Show();
            if (args.Kind == ActivationKind.Protocol) MainPage.Current?.SendEvent("resumed", null);
        }

        void Show()
        {
            // the full TV picture, no "TV safe" border
            ApplicationView.GetForCurrentView().SetDesiredBoundsMode(ApplicationViewBoundsMode.UseCoreWindow);
            if (!(Window.Current.Content is Frame frame))
            {
                frame = new Frame();
                Window.Current.Content = frame;
                frame.Navigate(typeof(MainPage));
            }
            // B on the controller is handled by the page, not used to leave the app
            SystemNavigationManager.GetForCurrentView().BackRequested += (s, a) => a.Handled = true;
            Window.Current.Activate();
        }
    }
}
