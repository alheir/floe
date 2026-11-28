`default_nettype none

// Cada presión del pulsador (pin con pull-up, activo en 0) alterna el LED rojo.
module top_led (
    input  wire btn,
    output wire led_red, led_green, led_blue
);
    wire clk, b;
    SB_HFOSC #(.CLKHF_DIV("0b00")) osc (.CLKHFPU(1'b1), .CLKHFEN(1'b1), .CLKHF(clk));
    SB_IO #(.PIN_TYPE(6'b0000_01), .PULLUP(1'b1)) io (.PACKAGE_PIN(btn), .D_IN_0(b));

    reg [1:0] s = 2'b11;
    reg on = 1'b0;
    always @(posedge clk) begin
        s <= {s[0], b};
        if (s == 2'b10) on <= ~on;
    end

    SB_RGBA_DRV #(.CURRENT_MODE("0b1"), .RGB0_CURRENT("0b000001"), .RGB1_CURRENT("0b000001"),
                  .RGB2_CURRENT("0b000001")) rgb (
        .CURREN(1'b1), .RGBLEDEN(1'b1), .RGB0PWM(1'b0), .RGB1PWM(1'b0), .RGB2PWM(on),
        .RGB0(led_green), .RGB1(led_blue), .RGB2(led_red));
endmodule
